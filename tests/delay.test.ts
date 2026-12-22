import { describe, expect, it } from 'vitest'
import { millisecondsToSeconds } from '../src/engine/delay'

describe('delay math', () => {
  it('converts milliseconds to seconds', () => {
    expect(millisecondsToSeconds(250)).toBe(0.25)
  })

  it('clamps to the 0 to 1000 ms UI range', () => {
    expect(millisecondsToSeconds(-10)).toBe(0)
    expect(millisecondsToSeconds(1500)).toBe(1)
  })

  it('returns zero for non-finite values', () => {
    expect(millisecondsToSeconds(Number.NaN)).toBe(0)
  })
})
