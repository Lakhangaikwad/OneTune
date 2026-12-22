export interface AudioDevice {
  deviceId: string
  label: string
  kind: 'audioinput' | 'audiooutput'
}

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
