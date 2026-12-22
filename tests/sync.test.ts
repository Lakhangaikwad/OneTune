import { describe, expect, it } from 'vitest'
import { estimateDriftCorrectionMs } from '../src/engine/sync'

describe('clock drift correction', () => {
  it('increases delay for a device whose clock has advanced faster', () => {
    expect(estimateDriftCorrectionMs(2, 2, 3, 1)).toBe(2)
  })

  it('does not correct a stable relative clock offset', () => {
    expect(estimateDriftCorrectionMs(4, 8, 7, 11)).toBe(0)
  })
})
