import { describe, expect, it } from 'vitest'
import {
  createDefaultDeviceSettings,
  normalizeDeviceSettings,
  reconcileDeviceSettings
} from '../src/engine/deviceSettings'
import type { AudioDevice, DeviceSettings } from '../src/shared/types'

describe('device settings matching', () => {
  it('keeps preferences by id and rematches changed ids by label', () => {
    const saved: DeviceSettings[] = [
      {
        ...createDefaultDeviceSettings('old-id', 'Studio speaker', true),
        volume: 0.6,
        delayMs: 125
      }
    ]
    const available: AudioDevice[] = [
      { deviceId: 'new-id', label: 'Studio speaker', kind: 'audiooutput' }
    ]

    expect(reconcileDeviceSettings(available, saved)).toEqual([
      {
        deviceId: 'new-id',
        label: 'Studio speaker',
        selected: true,
        volume: 0.6,
        muted: false,
        delayMs: 125,
        bassDb: 0,
        trebleDb: 0,
        eqEnabled: true,
        eqBands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        eqPreset: 'flat',
        soundMode: 'normal',
        balance: 0,
        surroundX: 0,
        surroundY: 0,
        limiterEnabled: true
      }
    ])
  })

  it('preserves disconnected device preferences for reconnect', () => {
    const saved: DeviceSettings[] = [
      {
        ...createDefaultDeviceSettings('disconnected', 'Old speaker', true),
        volume: 0.5,
        muted: true,
        delayMs: 250
      }
    ]

    expect(reconcileDeviceSettings([], saved)).toEqual(saved)
  })

  it('discards the special default output alias instead of retaining it', () => {
    const saved: DeviceSettings[] = [
      createDefaultDeviceSettings('default', 'Default - Speaker', true)
    ]

    expect(reconcileDeviceSettings([], saved)).toEqual([])
  })

  it('fills phase 3 defaults when loading a phase 1 preference', () => {
    const migrated = normalizeDeviceSettings(
      {
        selected: true,
        volume: 0.7,
        muted: false,
        delayMs: 80
      },
      'speaker-id',
      'Studio speaker'
    )

    expect(migrated).toMatchObject({
      deviceId: 'speaker-id',
      label: 'Studio speaker',
      selected: true,
      volume: 0.7,
      delayMs: 80,
      bassDb: 0,
      trebleDb: 0,
      eqBands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      soundMode: 'normal',
      limiterEnabled: true
    })
  })

  it('bounds loaded sound values before using them in the engine', () => {
    const migrated = normalizeDeviceSettings(
      {
        bassDb: 30,
        balance: -4,
        surroundX: 2,
        eqBands: [20, -20]
      },
      'speaker-id',
      'Studio speaker'
    )

    expect(migrated.bassDb).toBe(12)
    expect(migrated.balance).toBe(-1)
    expect(migrated.surroundX).toBe(1)
    expect(migrated.eqBands).toEqual([12, -12, 0, 0, 0, 0, 0, 0, 0, 0])
  })
})
