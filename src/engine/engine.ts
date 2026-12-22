import type { EngineCommand } from '../shared/ipc'
import type {
  AudioDevice,
  EngineStatus,
  LatencyRecord
} from '../shared/types'
import {
  cableInputLooksDefault,
  filterOutputDevices,
  findCableOutput
} from './deviceFilter'
import { millisecondsToSeconds, rampParameter } from './delay'

interface AudioSinkChain {
  context: AudioContext
  source: MediaStreamAudioSourceNode
  delay: DelayNode
  deviceGain: GainNode
  masterGain: GainNode
  analyser: AnalyserNode
}

interface AudioContextWithSink extends AudioContext {
  sinkId?: string
  setSinkId?: (sinkId: string) => Promise<void>
  baseLatency: number
  outputLatency: number
}

export class AudioEngine {
  private stream: MediaStream | null = null
  private chains = new Map<string, AudioSinkChain>()
  private delays = new Map<string, number>()
  private allDevices: AudioDevice[] = []
  private status: EngineStatus = {
    running: false,
    captureId: null,
    selectedOutputIds: [],
    error: null,
    cableOutputFound: false,
    cableInputFound: false,
    defaultOutputLooksCorrect: false
  }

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
      this.status.cableInputFound = cableInputLooksDefault(this.allDevices)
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

  async start(outputIds: string[]): Promise<void> {
    await this.stop()
    this.status.error = null

    try {
      await this.refreshDevices()
      const captureId = this.status.captureId
      if (!captureId) {
        this.status.error =
          'CABLE Output was not found. Install VB-CABLE and set CABLE Input as the Windows default playback device.'
        this.sendStatus()
        return
      }

      if (!this.status.defaultOutputLooksCorrect) {
        this.status.error =
          'CABLE Input does not appear to be the default Windows playback device.'
        this.sendStatus()
        return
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

      for (const deviceId of outputIds) {
        await this.createOutputChain(deviceId)
      }

      this.status.running = this.chains.size > 0
      this.status.selectedOutputIds = [...this.chains.keys()]
      this.sendStatus()

      if (this.status.running) this.startLatencyLogging()
    } catch (error) {
      this.status.running = false
      this.status.error = this.errorMessage(error)
      this.sendStatus()
    }
  }

  async stop(): Promise<void> {
    for (const chain of this.chains.values()) {
      chain.source.disconnect()
      await chain.context.close()
    }
    this.chains.clear()

    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop()
      this.stream = null
    }

    this.status.running = false
    this.status.selectedOutputIds = []
    this.sendStatus()
  }

  setDelay(deviceId: string, milliseconds: number): void {
    const chain = this.chains.get(deviceId)
    if (!chain) return

    const seconds = millisecondsToSeconds(milliseconds)
    this.delays.set(deviceId, seconds)
    rampParameter(chain.delay.delayTime, seconds, chain.context.currentTime)
  }

  handleCommand(command: EngineCommand): void {
    if (command.type === 'refresh-devices') {
      void this.refreshDevices()
    } else if (command.type === 'start') {
      void this.start(command.outputIds)
    } else if (command.type === 'stop') {
      void this.stop()
    } else if (command.type === 'set-delay') {
      this.setDelay(command.deviceId, command.milliseconds)
    }
  }

  private async createOutputChain(deviceId: string): Promise<void> {
    if (!this.stream) throw new Error('Capture stream is not available.')
    const context = new AudioContext({
      sampleRate: 48000,
      latencyHint: 'interactive'
    }) as AudioContextWithSink

    if (typeof context.setSinkId === 'function') {
      await context.setSinkId(deviceId)
    } else {
      await context.close()
      throw new Error('AudioContext.setSinkId is not available in this Electron runtime.')
    }

    await context.resume()
    const source = context.createMediaStreamSource(this.stream)
    const delay = context.createDelay(2)
    const deviceGain = context.createGain()
    const masterGain = context.createGain()
    const analyser = context.createAnalyser()

    delay.delayTime.value = this.delays.get(deviceId) ?? 0
    deviceGain.gain.value = 1
    masterGain.gain.value = 1
    analyser.fftSize = 2048

    source.connect(delay)
    delay.connect(deviceGain)
    deviceGain.connect(masterGain)
    masterGain.connect(analyser)
    analyser.connect(context.destination)

    this.chains.set(deviceId, {
      context,
      source,
      delay,
      deviceGain,
      masterGain,
      analyser
    })
  }

  private startLatencyLogging(): void {
    const startedAt = Date.now()
    const deadline = startedAt + 60 * 60 * 1000

    const interval = window.setInterval(() => {
      if (!this.status.running || Date.now() >= deadline) {
        window.clearInterval(interval)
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
          outputLatencySeconds:
            typeof (chain.context as AudioContextWithSink).outputLatency === 'number'
              ? (chain.context as AudioContextWithSink).outputLatency
              : null,
          contextCurrentTimeSeconds: chain.context.currentTime,
          wallClockTimeSeconds: (Date.now() - startedAt) / 1000
        }
        console.log('[OneTune latency]', record)
        this.sendMessage({ type: 'latency', record })
      }

      const times = [...this.chains.values()].map(
        (chain) => chain.context.currentTime
      )
      if (times.length > 1) {
        console.log('[OneTune context clock differences]', {
          wallClockSeconds: (Date.now() - startedAt) / 1000,
          contextTimes: [...this.chains.keys()].map((deviceId, index) => ({
            deviceId,
            currentTime: times[index]
          }))
        })
      }
    }, 5000)
  }

  private sendStatus(): void {
    this.sendMessage({ type: 'status', status: this.status })
  }

  private errorMessage(error: unknown): string {
    if (error instanceof DOMException) {
      return `${error.name}: ${error.message}`
    }
    if (error instanceof Error) return error.message
    return String(error)
  }
}
