export interface AudioDevice {
  deviceId: string
  label: string
  kind: 'audioinput' | 'audiooutput'
}

export type SoundMode =
  | 'normal'
  | 'left-only'
  | 'right-only'
  | 'mono'
  | 'swap'
  | 'wide'

export type EqPreset = 'flat' | 'bass-boost' | 'vocal' | 'bright' | 'warm' | 'custom'

export interface EngineStatus {
  running: boolean
  busy: boolean
  captureId: string | null
  selectedOutputIds: string[]
  error: string | null
  cableOutputFound: boolean
  cableInputFound: boolean
  defaultOutputLooksCorrect: boolean
}

export interface DeviceSettings {
  deviceId: string
  label: string
  selected: boolean
  volume: number
  muted: boolean
  delayMs: number
  bassDb: number
  trebleDb: number
  eqEnabled: boolean
  eqBands: number[]
  eqPreset: EqPreset
  soundMode: SoundMode
  balance: number
  surroundX: number
  surroundY: number
  limiterEnabled: boolean
}

export interface AppSettings {
  devices: DeviceSettings[]
  masterVolume: number
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  devices: [],
  masterVolume: 1
}

export interface LatencyRecord {
  timestamp: number
  deviceId: string
  baseLatencySeconds: number | null
  outputLatencySeconds: number | null
  contextCurrentTimeSeconds: number
  wallClockTimeSeconds: number
}

export interface DeviceMeter {
  deviceId: string
  min: number
  max: number
  level: number
  masterLevel: number
}

export interface SourceMeter {
  min: number
  max: number
  level: number
}
