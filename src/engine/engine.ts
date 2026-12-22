import type { EngineCommand } from '../shared/ipc'
import {
  DEFAULT_MIXER_SETTINGS,
  MIXER_BUS_IDS,
  type AppSettings,
  type AudioDevice,
  type DeviceMeter,
  type DeviceSettings,
  type EngineStatus,
  type LatencyRecord,
  type MixerBusId,
  type MixerInputMeter,
  type MixerInputSettings,
  type MixerSettings,
  type SourceMeter
} from '../shared/types'
import { createCalibrationChirp, findCorrelationPeak } from './correlation'
import {
  cableInputLooksDefault,
  filterOutputDevices,
  findCableOutput,
  hasCableInput
} from './deviceFilter'
import { millisecondsToSeconds, rampParameter } from './delay'
import gateProcessorUrl from './gate-processor.js?url'
import { MicrophoneRecorder } from './microphoneRecorder'
import {
  createRecordingFileName,
  normalizeMixerSettings,
  resolveOutputBus,
  shouldRouteInputToBus
} from './mixer'
import {
  EQ_BAND_FREQUENCIES,
  getBalanceGains,
  getSoundModeMatrix,
  getSurroundMix
} from './soundControls'
import { estimateDriftCorrectionMs } from './sync'

interface MixerInputChain {
  id: string
  deviceId: string
  isPrimary: boolean
  stream: MediaStream | null
  source: MediaStreamAudioSourceNode
  inputGain: GainNode
  gateNode: AudioWorkletNode | null
  compressor: DynamicsCompressorNode
  compDryGain: GainNode
  compWetGain: GainNode
  compOutput: GainNode
  analyser: AnalyserNode
  busSends: Map<MixerBusId, GainNode>
}

interface AudioSinkChain {
  context: AudioContext
  assignedBusId: MixerBusId
  source: MediaStreamAudioSourceNode
  sourceAnalyser: AnalyserNode
  sourceSilentGain: GainNode
  sourceGain: GainNode
  modeGains: [GainNode, GainNode, GainNode, GainNode]
  bassFilter: BiquadFilterNode
  trebleFilter: BiquadFilterNode
  eqFilters: BiquadFilterNode[]
  spatialLeft: PannerNode
  spatialRight: PannerNode
  spatialDryGain: GainNode
  spatialWetGain: GainNode
  spatialOutput: GainNode
  balanceGains: [GainNode, GainNode]
  balanceMerger: ChannelMergerNode
  delay: DelayNode
  toneGain: GainNode
  deviceGain: GainNode
  masterGain: GainNode
  limiter: DynamicsCompressorNode
  limiterWetGain: GainNode
  limiterDryGain: GainNode
  limiterOutput: GainNode
  deviceAnalyser: AnalyserNode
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
  handleDeviceChange(): Promise<void>
  handleCommand(command: EngineCommand): void
}

export class WebAudioEngine implements AudioEngine {
  private stream: MediaStream | null = null
  private mixerContext: AudioContext | null = null
  private mixerSettings: MixerSettings = normalizeMixerSettings(DEFAULT_MIXER_SETTINGS)
  private busDestinations = new Map<MixerBusId, MediaStreamAudioDestinationNode>()
  private inputStrips = new Map<string, MixerInputChain>()
  private primarySourceAnalyser: AnalyserNode | null = null
  private gateWorkletLoaded = false
  private mediaRecorder: MediaRecorder | null = null
  private recordingChunks: Blob[] = []
  private recordingBus: MixerBusId = 'bus-a'
  private recordingStartedAt = 0
  private recordingTimer: number | null = null
  private chains = new Map<string, AudioSinkChain>()
  private deviceSettings = new Map<string, DeviceSettings>()
  private testTone: RunningTestTone | null = null
  private delays = new Map<string, number>()
  private allDevices: AudioDevice[] = []
  private masterVolume = 1
  private driftCorrections = new Map<string, number>()
  private driftBaselines = new Map<string, number>()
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
  private driftTimer: number | null = null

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

  handleDeviceChange(): Promise<void> {
    const operation = this.commandQueue.then(() =>
      this.reconcileDeviceChange()
    )
    this.commandQueue = operation.catch((error: unknown) => {
      this.status.error = this.errorMessage(error)
      this.sendStatus()
    })
    return this.commandQueue
  }

  private async reconcileDeviceChange(): Promise<void> {
    const previousSelection = [...this.status.selectedOutputIds]
    await this.refreshDevices()
    if (!this.status.running || !this.stream) return

    const availableDevices = filterOutputDevices(this.allDevices)
    const availableIds = new Set(availableDevices.map((device) => device.deviceId))
    const selectedIds = previousSelection.map((deviceId) => {
      if (availableIds.has(deviceId)) return deviceId
      const oldLabel = this.deviceSettings.get(deviceId)?.label
      const replacement = oldLabel
        ? availableDevices.find((device) => device.label === oldLabel)
        : undefined
      return replacement?.deviceId ?? deviceId
    })
    const errors: string[] = []

    for (const [deviceId, chain] of [...this.chains]) {
      if (availableIds.has(deviceId)) continue
      this.chains.delete(deviceId)
      this.driftBaselines.delete(deviceId)
      try {
        chain.source.disconnect()
        await chain.context.close()
      } catch (error) {
        errors.push(`${this.deviceLabel(deviceId)}: ${this.errorMessage(error)}`)
      }
    }

    for (const deviceId of selectedIds) {
      if (!availableIds.has(deviceId) || this.chains.has(deviceId)) continue
      try {
        await this.createOutputChain(deviceId)
      } catch (error) {
        errors.push(`${this.deviceLabel(deviceId)} reconnect: ${this.errorMessage(error)}`)
      }
    }

    this.status.selectedOutputIds = selectedIds
    const waitingFor = selectedIds.filter(
      (deviceId) => !availableIds.has(deviceId) || !this.chains.has(deviceId)
    )
    this.status.error = errors.length > 0
      ? errors.join(' | ')
      : waitingFor.length > 0
        ? `Waiting for selected output to reconnect: ${waitingFor.map((id) => this.deviceLabel(id)).join(', ')}`
        : null
    if (this.chains.size >= 2) this.startDriftMonitoring()
    else this.stopDriftMonitoring()
    this.sendStatus()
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
    } else if (command.type === 'calibrate') {
      await this.calibrate(command.deviceIds, command.microphoneId)
    } else if (command.type === 'apply-settings') {
      await this.applySettings(command.settings)
    } else if (command.type === 'apply-mixer-settings') {
      await this.applyMixerSettings(command.mixer)
    } else if (command.type === 'start-recording') {
      this.startRecording(command.busId)
    } else if (command.type === 'stop-recording') {
      this.stopRecording()
    }
  }

  private async applyMixerSettings(mixer: MixerSettings): Promise<void> {
    this.mixerSettings = normalizeMixerSettings(mixer)
    if (!this.status.running || !this.mixerContext || !this.stream) return

    const errors = await this.syncMixerInputs()
    this.syncOutputBuses()
    if (errors.length > 0) {
      this.status.error = errors.join(' | ')
      this.sendStatus()
    }
  }

  private async initMixerGraph(): Promise<string[]> {
    if (!this.stream) throw new Error('Capture stream is not available.')
    const context = new AudioContext({
      sampleRate: 48000,
      latencyHint: 'interactive'
    })
    this.mixerContext = context
    this.busDestinations.clear()
    this.inputStrips.clear()
    this.gateWorkletLoaded = false

    try {
      await context.audioWorklet.addModule(gateProcessorUrl)
      this.gateWorkletLoaded = true
    } catch (error) {
      console.error('[OneTune] Noise gate worklet failed to load:', error)
    }

    for (const busId of MIXER_BUS_IDS) {
      const dest = context.createMediaStreamDestination()
      this.busDestinations.set(busId, dest)
    }

    await context.resume()
    return this.syncMixerInputs()
  }

  private async syncMixerInputs(): Promise<string[]> {
    const context = this.mixerContext
    if (!context || !this.stream) return []

    const errors: string[] = []
    const desiredInputs = new Map<string, MixerInputSettings>(
      this.mixerSettings.inputs.map((item) => [item.id, item])
    )

    for (const [id, strip] of [...this.inputStrips]) {
      const next = desiredInputs.get(id)
      const needsRemoval =
        !next || (!strip.isPrimary && (!next.enabled || next.deviceId !== strip.deviceId))
      if (!needsRemoval) continue
      this.disposeInputStrip(strip)
      this.inputStrips.delete(id)
    }

    for (const input of this.mixerSettings.inputs) {
      if (!input.isPrimary && !input.enabled) continue

      const existing = this.inputStrips.get(input.id)
      if (existing) {
        this.applyInputStripSettings(existing, input)
        continue
      }

      try {
        const strip = await this.createInputStrip(context, input)
        this.applyInputStripSettings(strip, input)
        this.inputStrips.set(input.id, strip)
      } catch (error) {
        errors.push(`${input.label}: ${this.errorMessage(error)}`)
      }
    }

    return errors
  }

  private async createInputStrip(
    context: AudioContext,
    input: MixerInputSettings
  ): Promise<MixerInputChain> {
    let ownedStream: MediaStream | null = null
    let sourceStream: MediaStream

    if (input.isPrimary) {
      if (!this.stream) throw new Error('Primary capture stream is unavailable.')
      sourceStream = this.stream
    } else {
      if (!input.deviceId) throw new Error('Input device ID is missing.')
      ownedStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: { exact: input.deviceId },
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 2,
          sampleRate: 48000
        },
        video: false
      })
      sourceStream = ownedStream
    }

    try {
      const source = context.createMediaStreamSource(sourceStream)
      const inputGain = context.createGain()
      const gateNode = this.gateWorkletLoaded
        ? new AudioWorkletNode(context, 'onetune-gate-processor', {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [2]
          })
        : null
      const compressor = context.createDynamicsCompressor()
      compressor.knee.value = 6
      compressor.attack.value = 0.005
      compressor.release.value = 0.15
      const compDryGain = context.createGain()
      const compWetGain = context.createGain()
      const compOutput = context.createGain()
      const analyser = context.createAnalyser()
      analyser.fftSize = 1024
      const busSends = new Map<MixerBusId, GainNode>()

      if (input.isPrimary) {
        const rawAnalyser = context.createAnalyser()
        rawAnalyser.fftSize = 1024
        const silentTap = context.createGain()
        silentTap.gain.value = 0
        source.connect(rawAnalyser)
        rawAnalyser.connect(silentTap)
        silentTap.connect(context.destination)
        this.primarySourceAnalyser = rawAnalyser
      }

      source.connect(inputGain)
      if (gateNode) {
        inputGain.connect(gateNode)
        gateNode.connect(compressor)
        gateNode.connect(compDryGain)
      } else {
        inputGain.connect(compressor)
        inputGain.connect(compDryGain)
      }
      compressor.connect(compWetGain)
      compWetGain.connect(compOutput)
      compDryGain.connect(compOutput)
      compOutput.connect(analyser)

      for (const busId of MIXER_BUS_IDS) {
        const send = context.createGain()
        send.gain.value = 0
        const destination = this.busDestinations.get(busId)
        if (destination) {
          compOutput.connect(send)
          send.connect(destination)
        }
        busSends.set(busId, send)
      }

      return {
        id: input.id,
        deviceId: input.deviceId,
        isPrimary: input.isPrimary,
        stream: ownedStream,
        source,
        inputGain,
        gateNode,
        compressor,
        compDryGain,
        compWetGain,
        compOutput,
        analyser,
        busSends
      }
    } catch (error) {
      if (ownedStream) {
        for (const track of ownedStream.getTracks()) track.stop()
      }
      throw error
    }
  }

  private applyInputStripSettings(
    strip: MixerInputChain,
    input: MixerInputSettings
  ): void {
    const context = this.mixerContext
    if (!context) return
    const now = context.currentTime
    const effectiveVolume = input.enabled && !input.muted ? this.clampUnit(input.volume) : 0
    rampParameter(strip.inputGain.gain, effectiveVolume, now)

    if (strip.gateNode) {
      const enabledParam = strip.gateNode.parameters.get('enabled')
      const thresholdParam = strip.gateNode.parameters.get('thresholdDb')
      if (enabledParam) enabledParam.setValueAtTime(input.gate.enabled ? 1 : 0, now)
      if (thresholdParam) thresholdParam.setValueAtTime(input.gate.thresholdDb, now)
    }

    strip.compressor.threshold.setValueAtTime(input.compressor.thresholdDb, now)
    strip.compressor.ratio.setValueAtTime(input.compressor.ratio, now)
    rampParameter(strip.compWetGain.gain, input.compressor.enabled ? 1 : 0, now)
    rampParameter(strip.compDryGain.gain, input.compressor.enabled ? 0 : 1, now)

    for (const busId of MIXER_BUS_IDS) {
      const send = strip.busSends.get(busId)
      if (!send) continue
      rampParameter(send.gain, shouldRouteInputToBus(input, busId) ? 1 : 0, now)
    }
  }

  private disposeInputStrip(strip: MixerInputChain): void {
    try {
      strip.source.disconnect()
      strip.inputGain.disconnect()
      strip.gateNode?.disconnect()
      strip.compressor.disconnect()
      strip.compDryGain.disconnect()
      strip.compWetGain.disconnect()
      strip.compOutput.disconnect()
      strip.analyser.disconnect()
      for (const send of strip.busSends.values()) send.disconnect()
    } catch (error) {
      console.error('[OneTune] Failed to disconnect mixer input strip:', error)
    }
    if (strip.isPrimary) {
      this.primarySourceAnalyser = null
    }
    if (strip.stream) {
      for (const track of strip.stream.getTracks()) track.stop()
    }
  }

  private syncOutputBuses(): void {
    for (const [deviceId, chain] of this.chains) {
      const targetBus = resolveOutputBus(this.mixerSettings, deviceId)
      if (chain.assignedBusId === targetBus) continue
      const destination = this.busDestinations.get(targetBus)
      if (!destination) continue
      try {
        chain.source.disconnect()
        const nextSource = chain.context.createMediaStreamSource(destination.stream)
        nextSource.connect(chain.sourceGain)
        nextSource.connect(chain.sourceAnalyser)
        chain.source = nextSource
        chain.assignedBusId = targetBus
      } catch (error) {
        this.status.error = `${this.deviceLabel(deviceId)} bus switch: ${this.errorMessage(error)}`
        this.sendStatus()
      }
    }
  }

  private startRecording(busId: MixerBusId): void {
    if (!this.status.running || !this.mixerContext) {
      this.sendMessage({
        type: 'error',
        error: 'Start the engine before recording a bus.'
      })
      return
    }
    const destination = this.busDestinations.get(busId)
    if (!destination) {
      this.sendMessage({
        type: 'error',
        error: 'Selected recording bus is not available.'
      })
      return
    }
    if (typeof MediaRecorder === 'undefined') {
      this.sendMessage({
        type: 'error',
        error: 'Audio recording is not supported in this runtime.'
      })
      return
    }

    this.stopRecording()
    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : ''

    try {
      const recorder = mimeType
        ? new MediaRecorder(destination.stream, { mimeType })
        : new MediaRecorder(destination.stream)
      this.recordingChunks = []
      this.recordingBus = busId
      this.recordingStartedAt = Date.now()
      this.mediaRecorder = recorder

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data.size > 0) this.recordingChunks.push(event.data)
      }
      recorder.onstop = () => {
        const chunks = this.recordingChunks
        this.recordingChunks = []
        this.stopRecordingTimer()
        const targetBus = this.recordingBus
        if (this.mediaRecorder === recorder) this.mediaRecorder = null
        this.sendRecordingState(false, targetBus, 0)
        if (chunks.length === 0) return
        const blob = new Blob(chunks, { type: mimeType || 'audio/webm' })
        void blob
          .arrayBuffer()
          .then((bytes) => {
            this.sendMessage({
              type: 'recording-ready',
              bytes,
              suggestedName: createRecordingFileName(targetBus),
              busId: targetBus
            })
          })
          .catch((error: unknown) => {
            this.sendMessage({
              type: 'error',
              error: `Could not finalize recording: ${this.errorMessage(error)}`
            })
          })
      }
      recorder.start(250)
      this.sendRecordingState(true, busId, 0)
      this.recordingTimer = window.setInterval(() => {
        const elapsedSeconds = (Date.now() - this.recordingStartedAt) / 1000
        this.sendRecordingState(true, this.recordingBus, elapsedSeconds)
      }, 500)
    } catch (error) {
      this.mediaRecorder = null
      this.stopRecordingTimer()
      this.sendRecordingState(false, busId, 0)
      this.sendMessage({
        type: 'error',
        error: `Could not start recording: ${this.errorMessage(error)}`
      })
    }
  }

  private stopRecording(): void {
    this.stopRecordingTimer()
    const recorder = this.mediaRecorder
    if (!recorder) return
    if (recorder.state !== 'inactive') {
      try {
        recorder.stop()
      } catch (error) {
        console.error('[OneTune] Failed to stop MediaRecorder:', error)
        this.mediaRecorder = null
        this.sendRecordingState(false, this.recordingBus, 0)
      }
    } else {
      this.mediaRecorder = null
      this.sendRecordingState(false, this.recordingBus, 0)
    }
  }

  private stopRecordingTimer(): void {
    if (this.recordingTimer !== null) {
      window.clearInterval(this.recordingTimer)
      this.recordingTimer = null
    }
  }

  private sendRecordingState(
    recording: boolean,
    busId: MixerBusId,
    elapsedSeconds: number
  ): void {
    this.sendMessage({
      type: 'recording-state',
      state: { recording, busId, elapsedSeconds }
    })
  }

  private async applySettings(settings: AppSettings): Promise<void> {
    const previousSettings = this.deviceSettings
    const previousMasterVolume = this.masterVolume
    const previousSelectedIds = new Set(this.status.selectedOutputIds)
    this.deviceSettings = new Map(
      settings.devices.map((item) => [
        item.deviceId,
        { ...item, eqBands: [...item.eqBands] }
      ])
    )
    this.masterVolume = this.clampUnit(settings.masterVolume)
    const masterChanged = this.masterVolume !== previousMasterVolume

    for (const [deviceId, preference] of this.deviceSettings) {
      const previous = previousSettings.get(deviceId)
      this.delays.set(deviceId, millisecondsToSeconds(preference.delayMs))
      const chain = this.chains.get(deviceId)
      if (!chain) continue

      const now = chain.context.currentTime
      if (!previous || previous.delayMs !== preference.delayMs) {
        rampParameter(
          chain.delay.delayTime,
          this.effectiveDelay(deviceId, preference.delayMs),
          now
        )
      }
      if (
        !previous ||
        previous.muted !== preference.muted ||
        previous.volume !== preference.volume
      ) {
        rampParameter(
          chain.deviceGain.gain,
          preference.muted ? 0 : this.clampUnit(preference.volume),
          now
        )
      }
      if (masterChanged) {
        rampParameter(chain.masterGain.gain, this.masterVolume, now)
      }
      if (this.soundSettingsChanged(previous, preference)) {
        this.applySoundSettings(chain, preference)
      }
    }

    if (!this.status.running || !this.stream) return

    await this.syncSelectedChains(settings.devices, previousSelectedIds)
  }

  private soundSettingsChanged(
    previous: DeviceSettings | undefined,
    next: DeviceSettings
  ): boolean {
    if (!previous) return true
    if (
      previous.soundMode !== next.soundMode ||
      previous.bassDb !== next.bassDb ||
      previous.trebleDb !== next.trebleDb ||
      previous.eqEnabled !== next.eqEnabled ||
      previous.balance !== next.balance ||
      previous.surroundX !== next.surroundX ||
      previous.surroundY !== next.surroundY ||
      previous.limiterEnabled !== next.limiterEnabled
    ) {
      return true
    }
    return next.eqBands.some((band, index) => band !== previous.eqBands[index])
  }

  private async syncSelectedChains(
    devices: DeviceSettings[],
    previousSelectedIds: Set<string>
  ): Promise<void> {
    const availableOutputIds = new Set(
      filterOutputDevices(this.allDevices).map((device) => device.deviceId)
    )
    const desiredIds = new Set(
      devices.filter((device) => device.selected).map((device) => device.deviceId)
    )
    const errors: string[] = []
    let changed = false

    for (const [deviceId, chain] of [...this.chains]) {
      if (desiredIds.has(deviceId)) continue
      changed = true
      if (this.testTone?.deviceId === deviceId) {
        this.stopTestTone()
      }
      this.chains.delete(deviceId)
      this.driftBaselines.delete(deviceId)
      this.driftCorrections.delete(deviceId)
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

    for (const deviceId of desiredIds) {
      if (!availableOutputIds.has(deviceId) || this.chains.has(deviceId)) continue
      changed = true
      try {
        await this.createOutputChain(deviceId)
      } catch (error) {
        errors.push(`${this.deviceLabel(deviceId)}: ${this.errorMessage(error)}`)
      }
    }

    const nextSelectedIds = [...desiredIds].filter(
      (deviceId) => availableOutputIds.has(deviceId) || previousSelectedIds.has(deviceId)
    )
    const selectionChanged =
      nextSelectedIds.length !== previousSelectedIds.size ||
      nextSelectedIds.some((deviceId) => !previousSelectedIds.has(deviceId))

    if (!changed && !selectionChanged && errors.length === 0) return

    this.status.selectedOutputIds = nextSelectedIds
    if (errors.length > 0) {
      this.status.error = errors.join(' | ')
    } else if (changed && this.chains.size === nextSelectedIds.length) {
      this.status.error = null
    }
    if (this.chains.size >= 2) this.startDriftMonitoring()
    else this.stopDriftMonitoring()
    this.sendStatus()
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

      const mixerErrors = await this.initMixerGraph()
      const errors: string[] = [...mixerErrors]
      for (const deviceId of outputIds) {
        try {
          await this.createOutputChain(deviceId)
        } catch (error) {
          errors.push(`${this.deviceLabel(deviceId)}: ${this.errorMessage(error)}`)
        }
      }

      if (errors.length > 0 && this.chains.size === 0) {
        throw new Error(`Could not start every selected output. ${errors.join(' | ')}`)
      }

      this.status.running = this.chains.size > 0
      this.status.selectedOutputIds = [...this.chains.keys()]
      this.status.error = errors.length > 0
        ? errors.join(' | ')
        : this.status.running
          ? null
          : 'No selected outputs could be started.'
      this.status.busy = false
      this.sendStatus()

      if (this.status.running) {
        this.startLatencyLogging()
        this.startMetering()
        this.startDriftMonitoring()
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
    this.stopDriftMonitoring()
    this.driftCorrections.clear()
    this.stopTestTone()
    this.stopRecording()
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

    for (const strip of this.inputStrips.values()) {
      this.disposeInputStrip(strip)
    }
    this.inputStrips.clear()
    this.busDestinations.clear()
    this.primarySourceAnalyser = null
    this.gateWorkletLoaded = false

    const mixerContext = this.mixerContext
    this.mixerContext = null
    if (mixerContext && mixerContext.state !== 'closed') {
      try {
        await mixerContext.close()
      } catch (error) {
        errors.push(`Mixer close: ${this.errorMessage(error)}`)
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
      const assignedBusId = resolveOutputBus(this.mixerSettings, deviceId)
      const busStream = this.busDestinations.get(assignedBusId)?.stream ?? this.stream
      const source = context.createMediaStreamSource(busStream)
      const sourceAnalyser = context.createAnalyser()
      const sourceSilentGain = context.createGain()
      const sourceGain = context.createGain()
      const modeSplitter = context.createChannelSplitter(2)
      const modeGains: [GainNode, GainNode, GainNode, GainNode] = [
        context.createGain(),
        context.createGain(),
        context.createGain(),
        context.createGain()
      ]
      const modeMerger = context.createChannelMerger(2)
      const bassFilter = context.createBiquadFilter()
      bassFilter.type = 'lowshelf'
      bassFilter.frequency.value = 150
      const trebleFilter = context.createBiquadFilter()
      trebleFilter.type = 'highshelf'
      trebleFilter.frequency.value = 4000
      const eqFilters = EQ_BAND_FREQUENCIES.map((frequency) => {
        const filter = context.createBiquadFilter()
        filter.type = 'peaking'
        filter.frequency.value = frequency
        filter.Q.value = 1.4
        return filter
      })
      const spatialSplitter = context.createChannelSplitter(2)
      const spatialLeft = context.createPanner()
      const spatialRight = context.createPanner()
      spatialLeft.panningModel = 'HRTF'
      spatialRight.panningModel = 'HRTF'
      spatialLeft.rolloffFactor = 0
      spatialRight.rolloffFactor = 0
      const spatialDryGain = context.createGain()
      const spatialWetGain = context.createGain()
      const spatialOutput = context.createGain()
      const balanceSplitter = context.createChannelSplitter(2)
      const balanceGains: [GainNode, GainNode] = [
        context.createGain(),
        context.createGain()
      ]
      const balanceMerger = context.createChannelMerger(2)
      const delay = context.createDelay(2)
      const toneGain = context.createGain()
      const deviceGain = context.createGain()
      const masterGain = context.createGain()
      const limiter = context.createDynamicsCompressor()
      limiter.threshold.value = -1
      limiter.knee.value = 0
      limiter.ratio.value = 20
      limiter.attack.value = 0.003
      limiter.release.value = 0.15
      const limiterWetGain = context.createGain()
      const limiterDryGain = context.createGain()
      const limiterOutput = context.createGain()
      const deviceAnalyser = context.createAnalyser()
      const masterAnalyser = context.createAnalyser()
      const preference = this.deviceSettings.get(deviceId)

      sourceGain.gain.value = 1
      sourceAnalyser.fftSize = 1024
      sourceSilentGain.gain.value = 0
      delay.delayTime.value =
        this.effectiveDelay(deviceId, preference?.delayMs ?? 0)
      toneGain.gain.value = 0
      deviceGain.gain.value =
        preference?.muted === true ? 0 : this.clampUnit(preference?.volume ?? 1)
      masterGain.gain.value = this.masterVolume
      deviceAnalyser.fftSize = 1024
      masterAnalyser.fftSize = 1024

      source.connect(sourceGain)
      source.connect(sourceAnalyser)
      sourceAnalyser.connect(sourceSilentGain)
      sourceSilentGain.connect(context.destination)
      sourceGain.connect(modeSplitter)
      modeSplitter.connect(modeGains[0], 0)
      modeGains[0].connect(modeMerger, 0, 0)
      modeSplitter.connect(modeGains[1], 0)
      modeGains[1].connect(modeMerger, 0, 1)
      modeSplitter.connect(modeGains[2], 1)
      modeGains[2].connect(modeMerger, 0, 0)
      modeSplitter.connect(modeGains[3], 1)
      modeGains[3].connect(modeMerger, 0, 1)
      modeMerger.connect(bassFilter)
      bassFilter.connect(trebleFilter)
      let equalizerOutput: AudioNode = trebleFilter
      for (const filter of eqFilters) {
        equalizerOutput.connect(filter)
        equalizerOutput = filter
      }
      equalizerOutput.connect(spatialSplitter)
      equalizerOutput.connect(spatialDryGain)
      spatialSplitter.connect(spatialLeft, 0)
      spatialSplitter.connect(spatialRight, 1)
      spatialLeft.connect(spatialWetGain)
      spatialRight.connect(spatialWetGain)
      spatialDryGain.connect(spatialOutput)
      spatialWetGain.connect(spatialOutput)
      spatialOutput.connect(balanceSplitter)
      balanceSplitter.connect(balanceGains[0], 0)
      balanceGains[0].connect(balanceMerger, 0, 0)
      balanceSplitter.connect(balanceGains[1], 1)
      balanceGains[1].connect(balanceMerger, 0, 1)
      balanceMerger.connect(delay)
      toneGain.connect(delay)
      delay.connect(deviceGain)
      deviceGain.connect(masterGain)
      masterGain.connect(limiter)
      limiter.connect(limiterWetGain)
      masterGain.connect(limiterDryGain)
      limiterWetGain.connect(limiterOutput)
      limiterDryGain.connect(limiterOutput)
      limiterOutput.connect(deviceAnalyser)
      deviceAnalyser.connect(masterAnalyser)
      masterAnalyser.connect(context.destination)

      const chain: AudioSinkChain = {
        context,
        assignedBusId,
        source,
        sourceAnalyser,
        sourceSilentGain,
        sourceGain,
        modeGains,
        bassFilter,
        trebleFilter,
        eqFilters,
        spatialLeft,
        spatialRight,
        spatialDryGain,
        spatialWetGain,
        spatialOutput,
        balanceGains,
        balanceMerger,
        delay,
        toneGain,
        deviceGain,
        masterGain,
        limiter,
        limiterWetGain,
        limiterDryGain,
        limiterOutput,
        deviceAnalyser,
        masterAnalyser
      }
      this.applySoundSettings(chain, preference)
      this.chains.set(deviceId, chain)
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
      rampParameter(
        chain.delay.delayTime,
        this.effectiveDelay(deviceId, milliseconds),
        chain.context.currentTime
      )
    }
  }

  private effectiveDelay(deviceId: string, defaultMilliseconds: number): number {
    const baseSeconds =
      this.delays.get(deviceId) ?? millisecondsToSeconds(defaultMilliseconds)
    const adjustment = this.driftCorrections.get(deviceId) ?? 0
    return millisecondsToSeconds(baseSeconds * 1000 + adjustment)
  }

  private applySoundSettings(
    chain: AudioSinkChain,
    settings: DeviceSettings | undefined
  ): void {
    const now = chain.context.currentTime
    const matrix = getSoundModeMatrix(settings?.soundMode ?? 'normal')
    chain.modeGains.forEach((gain, index) => {
      rampParameter(gain.gain, matrix[index]!, now)
    })
    rampParameter(chain.bassFilter.gain, settings?.bassDb ?? 0, now)
    rampParameter(chain.trebleFilter.gain, settings?.trebleDb ?? 0, now)
    chain.eqFilters.forEach((filter, index) => {
      const gain = settings?.eqEnabled === false ? 0 : settings?.eqBands[index] ?? 0
      rampParameter(filter.gain, gain, now)
    })

    const surroundX = settings?.surroundX ?? 0
    const surroundY = settings?.surroundY ?? 0
    const surroundMix = getSurroundMix(surroundX, surroundY)
    rampParameter(chain.spatialDryGain.gain, surroundMix.dry, now)
    rampParameter(chain.spatialWetGain.gain, surroundMix.wet, now)
    rampParameter(chain.spatialLeft.positionX, -0.5 + surroundX * 1.5, now)
    rampParameter(chain.spatialLeft.positionY, 0, now)
    rampParameter(chain.spatialLeft.positionZ, -0.5 + surroundY * 1.5, now)
    rampParameter(chain.spatialRight.positionX, 0.5 + surroundX * 1.5, now)
    rampParameter(chain.spatialRight.positionY, 0, now)
    rampParameter(chain.spatialRight.positionZ, -0.5 + surroundY * 1.5, now)

    const [leftGain, rightGain] = getBalanceGains(settings?.balance ?? 0)
    rampParameter(chain.balanceGains[0].gain, leftGain, now)
    rampParameter(chain.balanceGains[1].gain, rightGain, now)
    const limiterEnabled = settings?.limiterEnabled !== false
    rampParameter(chain.limiterWetGain.gain, limiterEnabled ? 1 : 0, now)
    rampParameter(chain.limiterDryGain.gain, limiterEnabled ? 0 : 1, now)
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
        error: 'Start the engine and enable this output before testing it.'
      })
      return
    }

    const preference = this.deviceSettings.get(deviceId)
    if (preference?.muted) {
      this.sendMessage({
        type: 'error',
        error: 'Unmute this output before playing a test tone.'
      })
      return
    }
    if (this.deviceVolume(deviceId) === 0) {
      this.sendMessage({
        type: 'error',
        error: 'Raise this output volume above 0% before playing a test tone.'
      })
      return
    }
    if (this.masterVolume === 0) {
      this.sendMessage({
        type: 'error',
        error: 'Raise Master volume above 0% before playing a test tone.'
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
    oscillator.onended = () => this.finishTestTone(oscillator)
  }

  private stopTestTone(): void {
    if (!this.testTone) return
    const runningTone = this.testTone
    this.testTone = null
    runningTone.oscillator.onended = null
    try {
      runningTone.oscillator.stop()
    } catch (error) {
      console.error('[OneTune] Could not stop the test tone oscillator:', error)
    }
    this.restoreAfterTestTone()
    runningTone.oscillator.disconnect()
    runningTone.gain.disconnect()
  }

  private finishTestTone(oscillator: OscillatorNode): void {
    const runningTone = this.testTone
    if (!runningTone || runningTone.oscillator !== oscillator) return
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

  private async calibrate(
    deviceIds: string[],
    microphoneId: string
  ): Promise<void> {
    const uniqueIds = [...new Set(deviceIds)]
    if (!this.status.running || uniqueIds.length < 2) {
      this.status.error = 'Start sharing and select at least two outputs to calibrate sync.'
      this.sendStatus()
      return
    }

    const missingIds = uniqueIds.filter((deviceId) => !this.chains.has(deviceId))
    if (missingIds.length > 0) {
      this.status.error = 'All selected outputs must be connected before calibration.'
      this.sendStatus()
      return
    }

    const recorder = new MicrophoneRecorder()
    const arrivals: Array<{ deviceId: string; milliseconds: number }> = []
    this.status.busy = true
    this.status.error = null
    this.stopTestTone()
    this.sendStatus()

    try {
      await recorder.start(microphoneId)
      await this.wait(150)

      for (let index = 0; index < uniqueIds.length; index += 1) {
        const deviceId = uniqueIds[index]!
        const chain = this.chains.get(deviceId)
        if (!chain) throw new Error(`${this.deviceLabel(deviceId)} was disconnected during calibration.`)

        this.sendMessage({
          type: 'calibration-progress',
          current: index + 1,
          total: uniqueIds.length,
          deviceName: this.deviceLabel(deviceId)
        })

        for (const [otherId, otherChain] of this.chains) {
          rampParameter(otherChain.sourceGain.gain, 0, otherChain.context.currentTime)
          rampParameter(otherChain.toneGain.gain, 0, otherChain.context.currentTime)
          rampParameter(
            otherChain.deviceGain.gain,
            otherId === deviceId ? 0.35 : 0,
            otherChain.context.currentTime
          )
          rampParameter(otherChain.masterGain.gain, 1, otherChain.context.currentTime)
        }

        const chirp = createCalibrationChirp(chain.context.sampleRate)
        const buffer = chain.context.createBuffer(
          1,
          chirp.length,
          chain.context.sampleRate
        )
        buffer.copyToChannel(Float32Array.from(chirp), 0)
        const source = chain.context.createBufferSource()
        source.buffer = buffer
        const frameMarker = recorder.currentFrame
        const outputTimestamp = chain.context.getOutputTimestamp()
        if (
          typeof outputTimestamp.performanceTime !== 'number' ||
          typeof outputTimestamp.contextTime !== 'number'
        ) {
          throw new Error('Output clock timestamp is unavailable for calibration.')
        }
        const scheduledContextTime = chain.context.currentTime + 0.15
        const scheduledPerformanceTime =
          outputTimestamp.performanceTime +
          (scheduledContextTime - outputTimestamp.contextTime) * 1000

        if (!Number.isFinite(scheduledPerformanceTime) || scheduledPerformanceTime <= 0) {
          throw new Error('Output clock timestamp is unavailable for calibration.')
        }

        rampParameter(chain.toneGain.gain, 1, chain.context.currentTime)
        source.connect(chain.toneGain)
        source.start(scheduledContextTime)
        await this.wait(700)

        const samples = recorder.readSince(frameMarker)
        const searchEnd = samples.length - chirp.length
        const coarsePeak = findCorrelationPeak(
          samples,
          chirp,
          0,
          searchEnd,
          8
        )
        const peak = coarsePeak
          ? findCorrelationPeak(
              samples,
              chirp,
              coarsePeak.offset - 8,
              coarsePeak.offset + 8
            )
          : null
        source.disconnect()

        if (!peak || peak.score < 0.12) {
          throw new Error(
            `Could not detect the calibration chirp from ${this.deviceLabel(deviceId)}. Check the microphone and speaker volume, then retry.`
          )
        }

        const arrivalPerformanceTime = recorder.frameToPerformanceTime(
          frameMarker + peak.offset
        )
        arrivals.push({
          deviceId,
          milliseconds: arrivalPerformanceTime - scheduledPerformanceTime
        })
      }

      const slowestArrival = Math.max(...arrivals.map((item) => item.milliseconds))
      const delays = arrivals.map((item) => ({
        deviceId: item.deviceId,
        delayMs: Math.max(
          0,
          Math.min(1000, Math.round(slowestArrival - item.milliseconds))
        )
      }))

      for (const item of delays) {
        this.delays.set(item.deviceId, millisecondsToSeconds(item.delayMs))
        this.driftCorrections.set(item.deviceId, 0)
        const chain = this.chains.get(item.deviceId)
        if (chain) {
          rampParameter(
            chain.delay.delayTime,
            millisecondsToSeconds(item.delayMs),
            chain.context.currentTime
          )
        }
      }
      this.sendMessage({ type: 'calibration-complete', delays })
      this.status.error = null
    } catch (error) {
      this.status.error = this.errorMessage(error)
    } finally {
      try {
        await recorder.stop()
      } catch (error) {
        this.status.error = `Microphone cleanup failed: ${this.errorMessage(error)}`
      }
      for (const [deviceId, chain] of this.chains) {
        rampParameter(chain.sourceGain.gain, 1, chain.context.currentTime)
        rampParameter(chain.toneGain.gain, 0, chain.context.currentTime)
        rampParameter(
          chain.deviceGain.gain,
          this.deviceVolume(deviceId),
          chain.context.currentTime
        )
        rampParameter(
          chain.masterGain.gain,
          this.masterVolume,
          chain.context.currentTime
        )
      }
      this.status.busy = false
      this.sendStatus()
      this.startDriftMonitoring()
    }
  }

  private startDriftMonitoring(): void {
    this.stopDriftMonitoring()
    const entries = [...this.chains.entries()]
    if (entries.length < 2) return

    for (const [deviceId, chain] of entries) {
      const timestamp = chain.context.getOutputTimestamp()
      if (
        typeof timestamp.performanceTime === 'number' &&
        typeof timestamp.contextTime === 'number' &&
        timestamp.performanceTime > 0
      ) {
        this.driftBaselines.set(
          deviceId,
          timestamp.performanceTime - timestamp.contextTime * 1000
        )
      }
    }

    const referenceId = entries[0]![0]
    this.driftTimer = window.setInterval(() => {
      const referenceChain = this.chains.get(referenceId)
      const referenceBaseline = this.driftBaselines.get(referenceId)
      if (!referenceChain || referenceBaseline === undefined) return

      const referenceTimestamp = referenceChain.context.getOutputTimestamp()
      if (
        typeof referenceTimestamp.performanceTime !== 'number' ||
        typeof referenceTimestamp.contextTime !== 'number'
      ) {
        return
      }
      const referenceCurrent =
        referenceTimestamp.performanceTime - referenceTimestamp.contextTime * 1000
      const drift: Array<{ deviceId: string; correctionMs: number }> = []

      for (const [deviceId, chain] of this.chains) {
        if (deviceId === referenceId) continue
        const baseline = this.driftBaselines.get(deviceId)
        if (baseline === undefined) continue
        const timestamp = chain.context.getOutputTimestamp()
        if (
          typeof timestamp.performanceTime !== 'number' ||
          typeof timestamp.contextTime !== 'number'
        ) {
          continue
        }
        const current = timestamp.performanceTime - timestamp.contextTime * 1000
        const measured = estimateDriftCorrectionMs(
          referenceBaseline,
          referenceCurrent,
          baseline,
          current
        )
        const previous = this.driftCorrections.get(deviceId) ?? 0
        const correctionMs = Math.max(
          -50,
          Math.min(50, previous * 0.75 + measured * 0.25)
        )
        this.driftCorrections.set(deviceId, correctionMs)
        rampParameter(
          chain.delay.delayTime,
          this.effectiveDelay(deviceId, 0),
          chain.context.currentTime
        )
        drift.push({ deviceId, correctionMs })
      }

      if (drift.length > 0) {
        console.log('[OneTune clock drift]', drift)
        this.sendMessage({ type: 'drift', devices: drift })
      }
    }, 5000)
  }

  private stopDriftMonitoring(): void {
    if (this.driftTimer !== null) {
      window.clearInterval(this.driftTimer)
      this.driftTimer = null
    }
    this.driftBaselines.clear()
  }

  private wait(milliseconds: number): Promise<void> {
    return new Promise((resolve) => window.setTimeout(resolve, milliseconds))
  }

  private startMetering(): void {
    this.meterTimer = window.setInterval(() => {
      const meters: DeviceMeter[] = []
      let sourceMeter: SourceMeter | null = null
      if (this.primarySourceAnalyser) {
        const sourceSamples = new Float32Array(this.primarySourceAnalyser.fftSize)
        this.primarySourceAnalyser.getFloatTimeDomainData(sourceSamples)
        const sourceMin = sourceSamples.reduce(
          (value, sample) => Math.min(value, sample),
          1
        )
        const sourceMax = sourceSamples.reduce(
          (value, sample) => Math.max(value, sample),
          -1
        )
        sourceMeter = {
          min: sourceMin,
          max: sourceMax,
          level: Math.max(Math.abs(sourceMin), Math.abs(sourceMax))
        }
      }
      for (const [deviceId, chain] of this.chains) {
        if (!sourceMeter) {
          const sourceSamples = new Float32Array(chain.sourceAnalyser.fftSize)
          chain.sourceAnalyser.getFloatTimeDomainData(sourceSamples)
          const sourceMin = sourceSamples.reduce(
            (value, sample) => Math.min(value, sample),
            1
          )
          const sourceMax = sourceSamples.reduce(
            (value, sample) => Math.max(value, sample),
            -1
          )
          sourceMeter = {
            min: sourceMin,
            max: sourceMax,
            level: Math.max(Math.abs(sourceMin), Math.abs(sourceMax))
          }
        }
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
      const mixerMeters: MixerInputMeter[] = []
      for (const strip of this.inputStrips.values()) {
        const samples = new Float32Array(strip.analyser.fftSize)
        strip.analyser.getFloatTimeDomainData(samples)
        const level = samples.reduce(
          (peak, sample) => Math.max(peak, Math.abs(sample)),
          0
        )
        mixerMeters.push({
          id: strip.id,
          level,
          reductionDb: Number.isFinite(strip.compressor.reduction)
            ? strip.compressor.reduction
            : 0
        })
      }
      this.sendMessage({ type: 'meters', meters, sourceMeter, mixerMeters })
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
