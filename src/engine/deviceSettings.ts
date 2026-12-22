import type {
  AudioDevice,
  DeviceSettings,
  EqPreset,
  SoundMode
} from '../shared/types'
import { EQ_BAND_FREQUENCIES } from './soundControls'

export function createDefaultDeviceSettings(
  deviceId: string,
  label: string,
  selected = false
): DeviceSettings {
  return {
    deviceId,
    label,
    selected,
    volume: 1,
    muted: false,
    delayMs: 0,
    bassDb: 0,
    trebleDb: 0,
    eqEnabled: true,
    eqBands: EQ_BAND_FREQUENCIES.map(() => 0),
    eqPreset: 'flat',
    soundMode: 'normal',
    balance: 0,
    surroundX: 0,
    surroundY: 0,
    limiterEnabled: true
  }
}

function bounded(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, value))
}

export function normalizeDeviceSettings(
  device: Partial<DeviceSettings>,
  deviceId: string,
  label: string
): DeviceSettings {
  const defaults = createDefaultDeviceSettings(deviceId, label)
  const validModes: SoundMode[] = [
    'normal',
    'left-only',
    'right-only',
    'mono',
    'swap',
    'wide'
  ]
  const validPresets: EqPreset[] = [
    'flat',
    'bass-boost',
    'vocal',
    'bright',
    'warm',
    'custom'
  ]
  const eqPreset =
    validPresets.find((preset) => preset === device.eqPreset) ?? defaults.eqPreset
  const soundMode =
    validModes.find((mode) => mode === device.soundMode) ?? defaults.soundMode
  return {
    ...defaults,
    ...device,
    deviceId,
    label,
    selected: typeof device.selected === 'boolean' ? device.selected : defaults.selected,
    volume: bounded(device.volume, defaults.volume, 0, 1),
    muted: typeof device.muted === 'boolean' ? device.muted : defaults.muted,
    delayMs: bounded(device.delayMs, defaults.delayMs, 0, 1000),
    bassDb: bounded(device.bassDb, defaults.bassDb, -12, 12),
    trebleDb: bounded(device.trebleDb, defaults.trebleDb, -12, 12),
    eqEnabled: typeof device.eqEnabled === 'boolean' ? device.eqEnabled : defaults.eqEnabled,
    eqBands: EQ_BAND_FREQUENCIES.map((_, index) =>
      bounded(device.eqBands?.[index], 0, -12, 12)
    ),
    eqPreset,
    soundMode,
    balance: bounded(device.balance, defaults.balance, -1, 1),
    surroundX: bounded(device.surroundX, defaults.surroundX, -1, 1),
    surroundY: bounded(device.surroundY, defaults.surroundY, -1, 1),
    limiterEnabled:
      typeof device.limiterEnabled === 'boolean'
        ? device.limiterEnabled
        : defaults.limiterEnabled
  }
}

export function reconcileDeviceSettings(
  available: AudioDevice[],
  saved: DeviceSettings[]
): DeviceSettings[] {
  const result = saved
    .filter((device) => device.deviceId !== 'default')
    .map((device) => normalizeDeviceSettings(device, device.deviceId, device.label))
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
      const preference = createDefaultDeviceSettings(device.deviceId, device.label)
      result.push(preference)
      claimed.add(preference.deviceId)
    }
  }

  return result
}
