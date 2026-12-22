class OneTuneGateProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      {
        name: 'enabled',
        defaultValue: 0,
        minValue: 0,
        maxValue: 1,
        automationRate: 'k-rate'
      },
      {
        name: 'thresholdDb',
        defaultValue: -45,
        minValue: -80,
        maxValue: 0,
        automationRate: 'k-rate'
      }
    ]
  }

  constructor() {
    super()
    this.gain = 1
    this.holdRemaining = 0
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0]
    const output = outputs[0]
    if (!input || !output || output.length === 0) return true

    const enabled = parameters.enabled[0] >= 0.5
    if (!enabled) {
      this.gain = 1
      this.holdRemaining = 0
      for (let channel = 0; channel < output.length; channel += 1) {
        const src = input[channel] || input[0]
        if (src) output[channel].set(src)
        else output[channel].fill(0)
      }
      return true
    }

    const thresholdDb = parameters.thresholdDb[0]
    const threshold = Math.pow(10, thresholdDb / 20)
    const frames = output[0].length
    const holdSamples = Math.round(sampleRate * 0.08)
    const attackStep = 1 / Math.max(1, sampleRate * 0.005)
    const releaseStep = 1 / Math.max(1, sampleRate * 0.12)

    let peak = 0
    for (let channel = 0; channel < input.length; channel += 1) {
      const data = input[channel]
      for (let i = 0; i < data.length; i += 1) {
        const abs = Math.abs(data[i])
        if (abs > peak) peak = abs
      }
    }

    if (peak >= threshold) {
      this.holdRemaining = holdSamples
    } else if (this.holdRemaining > 0) {
      this.holdRemaining = Math.max(0, this.holdRemaining - frames)
    }

    const open = peak >= threshold || this.holdRemaining > 0
    const target = open ? 1 : 0

    for (let i = 0; i < frames; i += 1) {
      if (this.gain < target) {
        this.gain = Math.min(target, this.gain + attackStep)
      } else if (this.gain > target) {
        this.gain = Math.max(target, this.gain - releaseStep)
      }
      for (let channel = 0; channel < output.length; channel += 1) {
        const src = input[channel] || input[0]
        output[channel][i] = src ? src[i] * this.gain : 0
      }
    }

    return true
  }
}

registerProcessor('onetune-gate-processor', OneTuneGateProcessor)
