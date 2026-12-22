export interface CorrelationPeak {
  offset: number
  score: number
}

export function createCalibrationChirp(
  sampleRate = 48000,
  durationSeconds = 0.12
): Float32Array {
  const length = Math.round(sampleRate * durationSeconds)
  const startFrequency = 700
  const endFrequency = Math.min(7000, sampleRate * 0.4)
  const sweepRate = Math.log(endFrequency / startFrequency) / durationSeconds
  const samples = new Float32Array(length)

  for (let index = 0; index < length; index += 1) {
    const time = index / sampleRate
    const phase =
      (2 * Math.PI * startFrequency * (Math.exp(sweepRate * time) - 1)) /
      sweepRate
    const window = 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / (length - 1))
    samples[index] = 0.2 * window * Math.sin(phase)
  }

  return samples
}

export function findCorrelationPeak(
  signal: Float32Array,
  template: Float32Array,
  searchStart = 0,
  searchEnd = signal.length - template.length,
  stride = 1
): CorrelationPeak | null {
  if (
    template.length === 0 ||
    signal.length < template.length ||
    !Number.isInteger(stride) ||
    stride < 1
  ) {
    return null
  }

  const firstOffset = Math.max(0, Math.ceil(searchStart))
  const lastOffset = Math.min(signal.length - template.length, Math.floor(searchEnd))
  if (firstOffset > lastOffset) return null

  let templateEnergy = 0
  for (const sample of template) templateEnergy += sample * sample
  if (templateEnergy <= Number.EPSILON) return null

  let peak: CorrelationPeak | null = null
  for (let offset = firstOffset; offset <= lastOffset; offset += stride) {
    let dot = 0
    let signalEnergy = 0
    for (let index = 0; index < template.length; index += 1) {
      const sample = signal[offset + index]!
      dot += sample * template[index]!
      signalEnergy += sample * sample
    }

    if (signalEnergy <= Number.EPSILON) continue
    const score = Math.abs(dot / Math.sqrt(templateEnergy * signalEnergy))
    if (peak === null || score > peak.score) peak = { offset, score }
  }

  return peak
}
