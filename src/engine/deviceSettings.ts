import type { AudioDevice, DeviceSettings } from '../shared/types'

export function reconcileDeviceSettings(
  available: AudioDevice[],
  saved: DeviceSettings[]
): DeviceSettings[] {
  const result = saved
    .filter((device) => device.deviceId !== 'default')
    .map((device) => ({ ...device }))
  const claimed = new Set<string>()

  for (const device of available) {
    let match = result.find(
      (preference) =>
        !claimed.has(preference.deviceId) &&
        preference.deviceId === device.deviceId
    )
    if (!match && device.label) {
      match = result.find(
        (preference) =>
          !claimed.has(preference.deviceId) && preference.label === device.label
      )
      if (match) match.deviceId = device.deviceId
    }

    if (match) {
      match.label = device.label
      claimed.add(match.deviceId)
    } else {
      const preference: DeviceSettings = {
        deviceId: device.deviceId,
        label: device.label,
        selected: false,
        volume: 1,
        muted: false,
        delayMs: 0
      }
      result.push(preference)
      claimed.add(preference.deviceId)
    }
  }

  return result
}
