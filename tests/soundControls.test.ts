import { describe, expect, it } from 'vitest'
import {
  EQ_BAND_FREQUENCIES,
  EQ_PRESETS,
  getBalanceGains,
  getSoundModeMatrix,
  getSurroundMix
} from '../src/engine/soundControls'

describe('device sound controls', () => {
  it('defines ten-band presets and standard sound mode matrices', () => {
    expect(EQ_BAND_FREQUENCIES).toHaveLength(10)
    expect(Object.values(EQ_PRESETS).every((preset) => preset.length === 10)).toBe(true)
    expect(getSoundModeMatrix('normal')).toEqual([1, 0, 0, 1])
    expect(getSoundModeMatrix('mono')).toEqual([0.5, 0.5, 0.5, 0.5])
    expect(getSoundModeMatrix('swap')).toEqual([0, 1, 1, 0])
    expect(getSoundModeMatrix('wide')).toEqual([1.25, -0.25, -0.25, 1.25])
  })

  it('keeps balance centered and attenuates only the opposite channel', () => {
    expect(getBalanceGains(0)).toEqual([1, 1])
    expect(getBalanceGains(-0.4)).toEqual([1, 0.6])
    expect(getBalanceGains(0.4)).toEqual([0.6, 1])
  })

  it('bypasses spatial processing at center and bounds the surround mix', () => {
    expect(getSurroundMix(0, 0)).toEqual({ dry: 1, wet: 0, radius: 0 })
    expect(getSurroundMix(1, 1).radius).toBe(1)
    expect(getSurroundMix(1, 1).wet).toBe(1)
  })
})
