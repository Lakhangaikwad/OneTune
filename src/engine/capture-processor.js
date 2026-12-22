class OneTuneCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.chunkSize = 1024
    this.buffer = new Float32Array(this.chunkSize)
    this.writeIndex = 0
    this.frameStart = currentFrame
  }

  process(inputs) {
    const channel = inputs[0]?.[0]
    if (!channel) return true

    for (let index = 0; index < channel.length; index += 1) {
      if (this.writeIndex === 0) this.frameStart = currentFrame + index
      this.buffer[this.writeIndex] = channel[index]
      this.writeIndex += 1

      if (this.writeIndex === this.chunkSize) {
        const samples = this.buffer
        this.buffer = new Float32Array(this.chunkSize)
        this.port.postMessage(
          { frameStart: this.frameStart, samples },
          [samples.buffer]
        )
        this.writeIndex = 0
      }
    }

    return true
  }
}

registerProcessor('onetune-capture-processor', OneTuneCaptureProcessor)
