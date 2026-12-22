import type { AppSettings, DeviceSettings, EqPreset } from '../shared/types'

export interface MasterToneSettings {
  bassDb: number
  trebleDb: number
  eqEnabled: boolean
  eqPreset: EqPreset
  eqBands: number[]
}

export function createDefaultMasterTone(): MasterToneSettings {
  return {
    bassDb: 0,
    trebleDb: 0,
    eqEnabled: false,
    eqPreset: 'flat',
    eqBands: Array(10).fill(0)
  }
}

function clampDecibels(value: number): number {
  return Math.min(12, Math.max(-12, value))
}

export function applyMasterTone(
  settings: AppSettings,
  masterTone: MasterToneSettings
): AppSettings {
  const hasMasterEqCurve =
    masterTone.eqEnabled && masterTone.eqBands.some((band) => band !== 0)

  return {
    ...settings,
    devices: settings.devices.map((device: DeviceSettings) => ({
      ...device,
      bassDb: clampDecibels(device.bassDb + masterTone.bassDb),
      trebleDb: clampDecibels(device.trebleDb + masterTone.trebleDb),
      eqEnabled: device.eqEnabled || masterTone.eqEnabled,
      eqPreset: hasMasterEqCurve ? 'custom' : device.eqPreset,
      eqBands: !masterTone.eqEnabled
        ? device.eqBands
        : device.eqBands.map((band, index) =>
            clampDecibels(
              (device.eqEnabled ? band : 0) + (masterTone.eqBands[index] ?? 0)
            )
          )
    }))
  }
}
