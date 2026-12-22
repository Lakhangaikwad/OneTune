import { describe, expect, it } from 'vitest'
import { reconcileDeviceSettings } from '../src/engine/deviceSettings'
import type { AudioDevice, DeviceSettings } from '../src/shared/types'

describe('device settings matching', () => {
  it('keeps preferences by id and rematches changed ids by label', () => {
    const saved: DeviceSettings[] = [
      {
        deviceId: 'old-id',
        label: 'Studio speaker',
        selected: true,
        volume: 0.6,
        muted: false,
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
        delayMs: 125
      }
    ])
  })

  it('preserves disconnected device preferences for reconnect', () => {
    const saved: DeviceSettings[] = [
      {
        deviceId: 'disconnected',
        label: 'Old speaker',
        selected: true,
        volume: 0.5,
        muted: true,
        delayMs: 250
      }
    ]

    expect(reconcileDeviceSettings([], saved)).toEqual(saved)
  })
})
