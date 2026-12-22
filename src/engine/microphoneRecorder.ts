import captureProcessorUrl from './capture-processor.js?url'

interface CapturedChunk {
  frameStart: number
  samples: Float32Array
}

interface CaptureMessage {
  frameStart: number
  samples: Float32Array
}

export class MicrophoneRecorder {
  private stream: MediaStream | null = null
  private context: AudioContext | null = null
  private chunks: CapturedChunk[] = []
  private latestFrame = 0
  private processorFailed = false

  get sampleRate(): number {
    if (!this.context) throw new Error('Microphone recorder is not running.')
    return this.context.sampleRate
  }

  get currentFrame(): number {
    return this.latestFrame
  }

  async start(deviceId: string): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: { exact: deviceId },
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1,
        sampleRate: 48000
      },
      video: false
    })

    try {
      this.context = new AudioContext({
        sampleRate: 48000,
        latencyHint: 'interactive'
      })
      await this.context.audioWorklet.addModule(captureProcessorUrl)
      const source = this.context.createMediaStreamSource(this.stream)
      const processor = new AudioWorkletNode(
        this.context,
        'onetune-capture-processor',
        { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] }
      )
      const silentOutput = this.context.createGain()
      silentOutput.gain.value = 0
      processor.port.onmessage = (event: MessageEvent<CaptureMessage>) => {
        const chunk = event.data
        this.chunks.push({
          frameStart: chunk.frameStart,
          samples: chunk.samples
        })
        this.latestFrame = chunk.frameStart + chunk.samples.length
        const minimumFrame = this.latestFrame - (this.context?.sampleRate ?? 48000) * 8
        this.chunks = this.chunks.filter(
          (captured) => captured.frameStart + captured.samples.length > minimumFrame
        )
      }
      processor.onprocessorerror = () => {
        this.processorFailed = true
        console.error('[OneTune] Microphone capture worklet failed.')
      }
      source.connect(processor)
      processor.connect(silentOutput)
      silentOutput.connect(this.context.destination)
      await this.context.resume()
    } catch (error) {
      try {
        await this.stop()
      } catch (cleanupError) {
        console.error('[OneTune] Microphone cleanup after startup failed:', cleanupError)
      }
      throw error
    }
  }

  readSince(frameStart: number): Float32Array {
    if (this.processorFailed) {
      throw new Error('The microphone capture processor stopped unexpectedly.')
    }
    const chunks = this.chunks.filter(
      (chunk) => chunk.frameStart + chunk.samples.length > frameStart
    )
    const totalLength = chunks.reduce(
      (length, chunk) =>
        length +
        chunk.samples.length -
        Math.max(0, frameStart - chunk.frameStart),
      0
    )
    const samples = new Float32Array(totalLength)
    let writeIndex = 0

    for (const chunk of chunks) {
      const skip = Math.max(0, frameStart - chunk.frameStart)
      const remaining = chunk.samples.subarray(skip)
      samples.set(remaining, writeIndex)
      writeIndex += remaining.length
    }
    return samples
  }

  frameToPerformanceTime(frame: number): number {
    if (!this.context) throw new Error('Microphone recorder is not running.')
    const timestamp = this.context.getOutputTimestamp()
    if (
      typeof timestamp.performanceTime !== 'number' ||
      typeof timestamp.contextTime !== 'number' ||
      !Number.isFinite(timestamp.performanceTime) ||
      timestamp.performanceTime <= 0
    ) {
      throw new Error('The microphone clock timestamp is unavailable.')
    }
    return (
      timestamp.performanceTime +
      (frame / this.context.sampleRate - timestamp.contextTime) * 1000
    )
  }

  async stop(): Promise<void> {
    const context = this.context
    this.context = null
    let closeError: unknown = null
    if (context && context.state !== 'closed') {
      try {
        await context.close()
      } catch (error) {
        closeError = error
      }
    }

    const stream = this.stream
    this.stream = null
    if (stream) {
      for (const track of stream.getTracks()) track.stop()
    }
    this.chunks = []
    this.latestFrame = 0
    this.processorFailed = false
    if (closeError) throw closeError
  }
}
