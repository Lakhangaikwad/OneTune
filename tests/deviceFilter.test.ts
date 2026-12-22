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

  it('identifies feedback and Hands-Free labels', () => {
    expect(isCableDevice(devices[2]!)).toBe(true)
    expect(isHandsFreeDevice(devices[3]!)).toBe(true)
  })
})
