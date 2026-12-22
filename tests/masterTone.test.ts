import { describe, expect, it } from 'vitest'
import { createDefaultDeviceSettings } from '../src/engine/deviceSettings'
import type { AppSettings } from '../src/shared/types'
import { applyMasterTone, type MasterToneSettings } from '../src/renderer/masterTone'

function makeSettings(): AppSettings {
  return {
    masterVolume: 1,
    devices: [
      {
        ...createDefaultDeviceSettings('first', 'First output', true),
        bassDb: 2,
        trebleDb: -3,
        eqEnabled: true,
        eqBands: [2, -2, 0, 0, 0, 0, 0, 0, 0, 0]
      },
      createDefaultDeviceSettings('second', 'Second output', true)
    ]
  }
}

const neutralMasterTone: MasterToneSettings = {
  bassDb: 0,
  trebleDb: 0,
  eqEnabled: false,
  eqPreset: 'flat',
  eqBands: Array(10).fill(0)
}

describe('master tone overlay', () => {
  it('adds master tone to each output without mutating saved per-output settings', () => {
    const settings = makeSettings()
    settings.devices[1]!.eqEnabled = false
    const masterTone: MasterToneSettings = {
      ...neutralMasterTone,
      bassDb: 3,
      trebleDb: 1,
      eqEnabled: true,
      eqPreset: 'custom',
      eqBands: [1, 2, 0, 0, 0, 0, 0, 0, 0, 0]
    }

    const result = applyMasterTone(settings, masterTone)

    expect(result.devices[0]).toMatchObject({
      bassDb: 5,
      trebleDb: -2,
      eqEnabled: true,
      eqPreset: 'custom',
      eqBands: [3, 0, 0, 0, 0, 0, 0, 0, 0, 0]
    })
    expect(result.devices[1]).toMatchObject({
      bassDb: 3,
      trebleDb: 1,
      eqEnabled: true,
      eqBands: [1, 2, 0, 0, 0, 0, 0, 0, 0, 0]
    })
    expect(settings.devices[0]).toMatchObject({
      bassDb: 2,
      trebleDb: -3,
      eqBands: [2, -2, 0, 0, 0, 0, 0, 0, 0, 0]
    })
  })

  it('clamps combined tone to the existing plus or minus 12 dB limits', () => {
    const settings = makeSettings()
    settings.devices[0]!.bassDb = 11
    settings.devices[0]!.trebleDb = -11
    settings.devices[0]!.eqBands[0] = 10

    const result = applyMasterTone(settings, {
      ...neutralMasterTone,
      bassDb: 5,
      trebleDb: -5,
      eqEnabled: true,
      eqBands: [5, 0, 0, 0, 0, 0, 0, 0, 0, 0]
    })

    expect(result.devices[0]).toMatchObject({
      bassDb: 12,
      trebleDb: -12,
      eqBands: [12, -2, 0, 0, 0, 0, 0, 0, 0, 0]
    })
  })

  it('leaves per-output equalizer values and bypass state unchanged when master EQ is off', () => {
    const settings = makeSettings()
    settings.devices[1]!.eqEnabled = false
    const result = applyMasterTone(settings, {
      ...neutralMasterTone,
      bassDb: 1,
      eqBands: [4, 0, 0, 0, 0, 0, 0, 0, 0, 0]
    })

    expect(result.devices[0]).toMatchObject({
      bassDb: 3,
      eqEnabled: true,
      eqBands: [2, -2, 0, 0, 0, 0, 0, 0, 0, 0]
    })
    expect(result.devices[1]).toMatchObject({
      eqEnabled: false,
      eqBands: Array(10).fill(0)
    })
  })

  it('does not re-enable a bypassed per-output EQ curve when master EQ is enabled', () => {
    const settings = makeSettings()
    settings.devices[0]!.eqEnabled = false
    settings.devices[0]!.eqBands = [6, -4, 0, 0, 0, 0, 0, 0, 0, 0]

    const result = applyMasterTone(settings, {
      ...neutralMasterTone,
      eqEnabled: true,
      eqPreset: 'custom',
      eqBands: [2, 1, 0, 0, 0, 0, 0, 0, 0, 0]
    })

    expect(result.devices[0]).toMatchObject({
      eqEnabled: true,
      eqPreset: 'custom',
      eqBands: [2, 1, 0, 0, 0, 0, 0, 0, 0, 0]
    })
  })
})
