import { describe, expect, it } from 'vitest'
import {
  cableInputLooksDefault,
  filterOutputDevices,
  findCableOutput,
  isCableDevice,
  isHandsFreeDevice
} from '../src/engine/deviceFilter'
import type { AudioDevice } from '../src/shared/types'

describe('device filtering', () => {
  const devices: AudioDevice[] = [
    { deviceId: 'input-cable', label: 'CABLE Output', kind: 'audioinput' },
    { deviceId: 'input-mic', label: 'Microphone', kind: 'audioinput' },
    { deviceId: 'default', label: 'Default - CABLE Input', kind: 'audiooutput' },
    { deviceId: 'out-cable', label: 'CABLE Input', kind: 'audiooutput' },
    { deviceId: 'out-hands', label: 'Bluetooth Hands-Free', kind: 'audiooutput' },
    { deviceId: 'out-speaker', label: 'USB Speakers', kind: 'audiooutput' }
  ]

  it('finds CABLE Output', () => {
    expect(findCableOutput(devices)?.deviceId).toBe('input-cable')
  })

  it('filters CABLE and Hands-Free outputs', () => {
    expect(filterOutputDevices(devices).map((device) => device.deviceId)).toEqual([
      'out-speaker'
    ])
  })

  it('detects CABLE Input as the default candidate', () => {
    expect(cableInputLooksDefault(devices)).toBe(true)
  })

  it('does not treat a present but non-default CABLE Input as the default', () => {
    expect(
      cableInputLooksDefault(
        devices.filter((device) => device.deviceId !== 'default')
      )
    ).toBe(false)
  })

  it('identifies feedback and Hands-Free labels', () => {
    expect(isCableDevice(devices.find((device) => device.deviceId === 'out-cable')!)).toBe(true)
    expect(isHandsFreeDevice(devices.find((device) => device.deviceId === 'out-hands')!)).toBe(true)
  })
})
