import type { AudioDevice } from '../shared/types'

export function isCableDevice(device: AudioDevice): boolean {
  const label = device.label.toLowerCase()
  return label.includes('cable') || label.includes('vb-audio')
}

export function isHandsFreeDevice(device: AudioDevice): boolean {
  return device.label.toLowerCase().includes('hands-free')
}

export function filterOutputDevices(devices: AudioDevice[]): AudioDevice[] {
  return devices.filter(
    (device) =>
      device.kind === 'audiooutput' &&
      device.deviceId !== 'default' &&
      !isCableDevice(device) &&
      !isHandsFreeDevice(device)
  )
}

export function findCableOutput(devices: AudioDevice[]): AudioDevice | null {
  return (
    devices.find(
      (device) =>
        device.kind === 'audioinput' &&
        /cable output/i.test(device.label)
    ) ?? null
  )
}

export function cableInputLooksDefault(devices: AudioDevice[]): boolean {
  return devices.some(
    (device) =>
      device.kind === 'audiooutput' &&
      device.deviceId === 'default' &&
      /cable input/i.test(device.label)
  )
}

export function hasCableInput(devices: AudioDevice[]): boolean {
  return devices.some(
    (device) =>
      device.kind === 'audiooutput' && /cable input/i.test(device.label)
  )
}
