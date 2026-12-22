import { describe, expect, it } from 'vitest'
import {
  createCalibrationChirp,
  findCorrelationPeak
} from '../src/engine/correlation'

describe('chirp correlation', () => {
  it('locates the chirp in a captured signal', () => {
    const chirp = createCalibrationChirp(8000, 0.08)
    const signal = new Float32Array(5000)
    signal.set(chirp, 1732)

    expect(findCorrelationPeak(signal, chirp)).toMatchObject({
      offset: 1732,
      score: 1
    })
  })

  it('tolerates noise and inverted microphone polarity', () => {
    const chirp = createCalibrationChirp(8000, 0.08)
    const signal = new Float32Array(5000)
    signal.set(chirp.map((sample) => -sample), 1234)
    for (let index = 0; index < signal.length; index += 1) {
      signal[index] = signal[index]! + Math.sin(index * 0.73) * 0.002
    }

    const peak = findCorrelationPeak(signal, chirp)
    expect(peak?.offset).toBe(1234)
    expect(peak?.score).toBeGreaterThan(0.9)
  })

  it('rejects silence and invalid search windows', () => {
    const chirp = createCalibrationChirp(8000, 0.08)
    expect(findCorrelationPeak(new Float32Array(5000), chirp)).toBeNull()
    expect(findCorrelationPeak(new Float32Array(5000), chirp, 4500)).toBeNull()
  })
})
