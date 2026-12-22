import type { EngineCommand } from '../shared/ipc'
import type {
  AppSettings,
  AudioDevice,
  DeviceMeter,
  DeviceSettings,
  EngineStatus,
  LatencyRecord
} from '../shared/types'
import {
  cableInputLooksDefault,
  filterOutputDevices,
  findCableOutput,
  hasCableInput
} from './deviceFilter'
import { millisecondsToSeconds, rampParameter } from './delay'

interface AudioSinkChain {
  context: AudioContext
  source: MediaStreamAudioSourceNode
  sourceGain: GainNode
  delay: DelayNode
  toneGain: GainNode
  deviceGain: GainNode
  deviceAnalyser: AnalyserNode
  masterGain: GainNode
  masterAnalyser: AnalyserNode
}

type AudioContextWithSink = AudioContext & {
  setSinkId?: (sinkId: string) => Promise<void>
}

interface RunningTestTone {
  oscillator: OscillatorNode
  gain: GainNode
  deviceId: string
}

export interface AudioEngine {
  refreshDevices(): Promise<void>
  handleCommand(command: EngineCommand): void
}

export class WebAudioEngine implements AudioEngine {
  private stream: MediaStream | null = null
  private chains = new Map<string, AudioSinkChain>()
  private deviceSettings = new Map<string, DeviceSettings>()
  private testTone: RunningTestTone | null = null
  private delays = new Map<string, number>()
  private allDevices: AudioDevice[] = []
  private masterVolume = 1
  private status: EngineStatus = {
    running: false,
    busy: false,
    captureId: null,
    selectedOutputIds: [],
    error: null,
    cableOutputFound: false,
    cableInputFound: false,
    defaultOutputLooksCorrect: false
  }
  private commandQueue: Promise<void> = Promise.resolve()
  private latencyTimer: number | null = null
  private meterTimer: number | null = null

  constructor(
    private readonly sendMessage: (message: unknown) => void
  ) {}

  async refreshDevices(): Promise<void> {
    if (!navigator.mediaDevices?.enumerateDevices) {
      this.status.error = 'Media device enumeration is not available.'
      this.sendStatus()
      return
    }

    try {
      const devices = await navigator.mediaDevices.enumerateDevices()
      this.allDevices = devices
        .filter((device) => device.kind === 'audioinput' || device.kind === 'audiooutput')
        .map((device) => ({
          deviceId: device.deviceId,
          label: device.label,
          kind: device.kind as 'audioinput' | 'audiooutput'
        }))

      const cableOutput = findCableOutput(this.allDevices)
      this.status.captureId = cableOutput?.deviceId ?? null
      this.status.cableOutputFound = cableOutput !== null
      this.status.cableInputFound = hasCableInput(this.allDevices)
      this.status.defaultOutputLooksCorrect =
        cableInputLooksDefault(this.allDevices)

      this.sendMessage({
        type: 'devices',
        outputs: filterOutputDevices(this.allDevices),
        inputs: this.allDevices.filter((device) => device.kind === 'audioinput')
      })
      this.sendStatus()
    } catch (error) {
      this.status.error = this.errorMessage(error)
      this.sendStatus()
    }
  }

  handleCommand(command: EngineCommand): void {
    this.commandQueue = this.commandQueue
      .then(() => this.executeCommand(command))
      .catch((error: unknown) => {
        this.status.error = this.errorMessage(error)
        this.status.busy = false
        this.sendStatus()
      })
  }

  private async executeCommand(command: EngineCommand): Promise<void> {
    if (command.type === 'refresh-devices') {
      await this.refreshDevices()
    } else if (command.type === 'start') {
      await this.start(command.outputIds)
    } else if (command.type === 'stop') {
      await this.stop()
    } else if (command.type === 'set-delay') {
      this.setDelay(command.deviceId, command.milliseconds)
    } else if (command.type === 'set-volume') {
      this.setVolume(command.deviceId, command.volume)
    } else if (command.type === 'set-mute') {
      this.setMute(command.deviceId, command.muted)
    } else if (command.type === 'set-master-volume') {
      this.setMasterVolume(command.volume)
    } else if (command.type === 'test-tone') {
      this.playTestTone(command.deviceId)
    } else if (command.type === 'apply-settings') {
      this.applySettings(command.settings)
    }
  }

  private applySettings(settings: AppSettings): void {
    this.deviceSettings = new Map(
      settings.devices.map((item) => [item.deviceId, item])
    )
    this.masterVolume = this.clampUnit(settings.masterVolume)
    for (const [deviceId, preference] of this.deviceSettings) {
      this.delays.set(deviceId, millisecondsToSeconds(preference.delayMs))
    }
  }

  private async start(outputIds: string[]): Promise<void> {
    this.status.busy = true
    this.status.error = null
    this.sendStatus()

    const cleanupErrors = await this.disposeAudioResources()
    if (cleanupErrors.length > 0) {
      this.status.error = `Could not fully stop the previous audio session: ${cleanupErrors.join('; ')}`
      this.status.busy = false
      this.sendStatus()
      return
    }

    try {
      await this.refreshDevices()
      const captureId = this.status.captureId
      if (!captureId) {
        throw new Error(
          'CABLE Output was not found. Install VB-CABLE and set CABLE Input as the Windows default playback device.'
        )
      }

      if (!this.status.defaultOutputLooksCorrect) {
        throw new Error(
          'CABLE Input does not appear to be the default Windows playback device.'
        )
      }

      if (outputIds.length === 0) {
        throw new Error('Select at least one playback output.')
      }
      const availableOutputIds = new Set(
        filterOutputDevices(this.allDevices).map((device) => device.deviceId)
      )
      const invalidOutputIds = outputIds.filter(
        (deviceId) => !availableOutputIds.has(deviceId)
      )
      if (invalidOutputIds.length > 0) {
        throw new Error(
          'A selected output is no longer available or cannot be used for playback. Refresh the device list and select an available output.'
        )
      }

      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: { exact: captureId },
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 2,
          sampleRate: 48000
        },
        video: false
      })

      const errors: string[] = []
      for (const deviceId of outputIds) {
        try {
          await this.createOutputChain(deviceId)
        } catch (error) {
          errors.push(`${this.deviceLabel(deviceId)}: ${this.errorMessage(error)}`)
        }
      }

      if (errors.length > 0) {
        throw new Error(`Could not start every selected output. ${errors.join(' | ')}`)
      }

      this.status.running = this.chains.size > 0
      this.status.selectedOutputIds = [...this.chains.keys()]
      this.status.error = this.status.running
        ? null
        : 'No selected outputs could be started.'
      this.status.busy = false
      this.sendStatus()

      if (this.status.running) {
        this.startLatencyLogging()
        this.startMetering()
      }
    } catch (error) {
      const originalError = this.errorMessage(error)
      const cleanup = await this.disposeAudioResources()
      this.status.running = false
      this.status.selectedOutputIds = []
      this.status.error =
        cleanup.length > 0
          ? `${originalError} Cleanup: ${cleanup.join('; ')}`
          : originalError
      this.status.busy = false
      this.sendStatus()
    }
  }

  private async stop(): Promise<void> {
    this.status.busy = true
    this.sendStatus()
    const errors = await this.disposeAudioResources()
    this.status.running = false
    this.status.busy = false
    this.status.selectedOutputIds = []
    this.status.error =
      errors.length > 0 ? `Audio stop had errors: ${errors.join('; ')}` : null
    this.sendStatus()
  }

  private async disposeAudioResources(): Promise<string[]> {
    this.stopLogging()
    this.stopTestTone()
    const errors: string[] = []
    const chains = [...this.chains.entries()]
    this.chains.clear()

    for (const [deviceId, chain] of chains) {
      try {
        chain.source.disconnect()
      } catch (error) {
        errors.push(`${this.deviceLabel(deviceId)} disconnect: ${this.errorMessage(error)}`)
      }
      try {
        await chain.context.close()
      } catch (error) {
        errors.push(`${this.deviceLabel(deviceId)} close: ${this.errorMessage(error)}`)
      }
    }

    const stream = this.stream
    this.stream = null
    if (stream) {
      for (const track of stream.getTracks()) track.stop()
    }
    return errors
  }

  private async createOutputChain(deviceId: string): Promise<void> {
    if (!this.stream) throw new Error('Capture stream is not available.')
    const context = new AudioContext({
      sampleRate: 48000,
      latencyHint: 'interactive'
    }) as AudioContextWithSink

    try {
      if (typeof context.setSinkId !== 'function') {
        throw new Error('AudioContext.setSinkId is not available in this Electron runtime.')
      }
      await context.setSinkId(deviceId)
      await context.resume()
      const source = context.createMediaStreamSource(this.stream)
      const sourceGain = context.createGain()
      const delay = context.createDelay(2)
      const toneGain = context.createGain()
      const deviceGain = context.createGain()
      const deviceAnalyser = context.createAnalyser()
      const masterGain = context.createGain()
      const masterAnalyser = context.createAnalyser()
      const preference = this.deviceSettings.get(deviceId)

      sourceGain.gain.value = 1
      delay.delayTime.value =
        this.delays.get(deviceId) ?? millisecondsToSeconds(preference?.delayMs ?? 0)
      toneGain.gain.value = 0
      deviceGain.gain.value =
        preference?.muted === true ? 0 : this.clampUnit(preference?.volume ?? 1)
      masterGain.gain.value = this.masterVolume
      deviceAnalyser.fftSize = 1024
      masterAnalyser.fftSize = 1024

      source.connect(sourceGain)
      sourceGain.connect(delay)
      toneGain.connect(delay)
      delay.connect(deviceGain)
      deviceGain.connect(deviceAnalyser)
      deviceAnalyser.connect(masterGain)
      masterGain.connect(masterAnalyser)
      masterAnalyser.connect(context.destination)

      this.chains.set(deviceId, {
        context,
        source,
        sourceGain,
        delay,
        toneGain,
        deviceGain,
        deviceAnalyser,
        masterGain,
        masterAnalyser
      })
    } catch (error) {
      try {
        if (context.state !== 'closed') await context.close()
      } catch (closeError) {
        console.error('[OneTune] Failed to close an unusable audio context:', closeError)
      }
      throw error
    }
  }

  private setDelay(deviceId: string, milliseconds: number): void {
    const seconds = millisecondsToSeconds(milliseconds)
    this.delays.set(deviceId, seconds)
    const chain = this.chains.get(deviceId)
    if (chain) {
      rampParameter(chain.delay.delayTime, seconds, chain.context.currentTime)
    }
  }

  private setVolume(deviceId: string, volume: number): void {
    const boundedVolume = this.clampUnit(volume)
    const preference = this.deviceSettings.get(deviceId)
    if (preference) preference.volume = boundedVolume
    const chain = this.chains.get(deviceId)
    if (chain && !preference?.muted) {
      rampParameter(chain.deviceGain.gain, boundedVolume, chain.context.currentTime)
    }
  }

  private setMute(deviceId: string, muted: boolean): void {
    const preference = this.deviceSettings.get(deviceId)
    if (preference) preference.muted = muted
    const chain = this.chains.get(deviceId)
    if (chain) {
      const volume = preference?.volume ?? 1
      rampParameter(
        chain.deviceGain.gain,
        muted ? 0 : volume,
        chain.context.currentTime
      )
    }
  }

  private setMasterVolume(volume: number): void {
    this.masterVolume = this.clampUnit(volume)
    for (const chain of this.chains.values()) {
      rampParameter(
        chain.masterGain.gain,
        this.masterVolume,
        chain.context.currentTime
      )
    }
  }

  private playTestTone(deviceId: string): void {
    const target = this.chains.get(deviceId)
    if (!target) {
      this.sendMessage({
        type: 'error',
        error: 'Start audio sharing before testing an output.'
      })
      return
    }

    this.stopTestTone()
    for (const chain of this.chains.values()) {
      rampParameter(chain.sourceGain.gain, 0, chain.context.currentTime)
      rampParameter(
        chain.deviceGain.gain,
        chain === target ? this.deviceVolume(deviceId) : 0,
        chain.context.currentTime
      )
    }

    const oscillator = target.context.createOscillator()
    const gain = target.context.createGain()
    rampParameter(target.toneGain.gain, 1, target.context.currentTime)
    oscillator.type = 'sine'
    oscillator.frequency.value = 440
    gain.gain.setValueAtTime(0.0001, target.context.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.15, target.context.currentTime + 0.015)
    oscillator.connect(gain)
    gain.connect(target.toneGain)
    oscillator.start()
    oscillator.stop(target.context.currentTime + 1)
    this.testTone = { oscillator, gain, deviceId }
    oscillator.onended = () => this.finishTestTone()
  }

  private stopTestTone(): void {
    if (!this.testTone) return
    const runningTone = this.testTone
    this.testTone = null
    try {
      runningTone.oscillator.stop()
    } catch (error) {
      console.error('[OneTune] Could not stop the test tone oscillator:', error)
    }
    this.restoreAfterTestTone()
    runningTone.oscillator.disconnect()
    runningTone.gain.disconnect()
  }

  private finishTestTone(): void {
    const runningTone = this.testTone
    if (!runningTone) return
    this.testTone = null
    runningTone.oscillator.disconnect()
    runningTone.gain.disconnect()
    this.restoreAfterTestTone()
  }

  private restoreAfterTestTone(): void {
    for (const [deviceId, chain] of this.chains) {
      rampParameter(chain.sourceGain.gain, 1, chain.context.currentTime)
      rampParameter(chain.toneGain.gain, 0, chain.context.currentTime)
      rampParameter(
        chain.deviceGain.gain,
        this.deviceVolume(deviceId),
        chain.context.currentTime
      )
    }
  }

  private deviceVolume(deviceId: string): number {
    const preference = this.deviceSettings.get(deviceId)
    return preference?.muted ? 0 : this.clampUnit(preference?.volume ?? 1)
  }

  private startMetering(): void {
    this.meterTimer = window.setInterval(() => {
      const meters: DeviceMeter[] = []
      for (const [deviceId, chain] of this.chains) {
        const samples = new Float32Array(chain.deviceAnalyser.fftSize)
        chain.deviceAnalyser.getFloatTimeDomainData(samples)
        const min = samples.reduce((value, sample) => Math.min(value, sample), 1)
        const max = samples.reduce((value, sample) => Math.max(value, sample), -1)
        const masterSamples = new Float32Array(chain.masterAnalyser.fftSize)
        chain.masterAnalyser.getFloatTimeDomainData(masterSamples)
        const masterLevel = masterSamples.reduce(
          (level, sample) => Math.max(level, Math.abs(sample)),
          0
        )
        meters.push({
          deviceId,
          min,
          max,
          level: Math.max(Math.abs(min), Math.abs(max)),
          masterLevel
        })
      }
      this.sendMessage({ type: 'meters', meters })
    }, 33)
  }

  private startLatencyLogging(): void {
    const startedAt = Date.now()
    const deadline = startedAt + 60 * 60 * 1000
    this.latencyTimer = window.setInterval(() => {
      if (!this.status.running || Date.now() >= deadline) {
        this.stopLogging()
        return
      }

      for (const [deviceId, chain] of this.chains) {
        const record: LatencyRecord = {
          timestamp: Date.now(),
          deviceId,
          baseLatencySeconds:
            typeof chain.context.baseLatency === 'number'
              ? chain.context.baseLatency
              : null,
          outputLatencySeconds: chain.context.outputLatency,
          contextCurrentTimeSeconds: chain.context.currentTime,
          wallClockTimeSeconds: (Date.now() - startedAt) / 1000
        }
        console.log('[OneTune latency]', record)
        this.sendMessage({ type: 'latency', record })
      }

      const contextTimes = [...this.chains.entries()].map(
        ([deviceId, chain]) => ({
          deviceId,
          currentTime: chain.context.currentTime
        })
      )
      if (contextTimes.length > 1) {
        console.log('[OneTune independent context clocks]', {
          wallClockSeconds: (Date.now() - startedAt) / 1000,
          contextTimes
        })
      }
    }, 5000)
  }

  private stopLogging(): void {
    if (this.latencyTimer !== null) {
      window.clearInterval(this.latencyTimer)
      this.latencyTimer = null
    }
    if (this.meterTimer !== null) {
      window.clearInterval(this.meterTimer)
      this.meterTimer = null
    }
  }

  private sendStatus(): void {
    this.sendMessage({ type: 'status', status: this.status })
  }

  private deviceLabel(deviceId: string): string {
    return this.allDevices.find((device) => device.deviceId === deviceId)?.label ?? deviceId
  }

  private clampUnit(value: number): number {
    return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0
  }

  private errorMessage(error: unknown): string {
    if (error instanceof DOMException) {
      return `${error.name}: ${error.message}`
    }
    if (error instanceof Error) return error.message
    return String(error)
  }
}
