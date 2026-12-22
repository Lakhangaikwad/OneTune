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

export interface ShortcutSettings {
  toggleEngine: string
  toggleMuteAll: string
  volumeUp: string
  volumeDown: string
}

export interface DesktopSettings {
  closeToTray: boolean
  launchAtStartup: boolean
  startMinimized: boolean
  shortcutsEnabled: boolean
  shortcuts: ShortcutSettings
}

export const DEFAULT_DESKTOP_SETTINGS: DesktopSettings = {
  closeToTray: true,
  launchAtStartup: false,
  startMinimized: true,
  shortcutsEnabled: true,
  shortcuts: {
    toggleEngine: 'CommandOrControl+Alt+E',
    toggleMuteAll: 'CommandOrControl+Alt+M',
    volumeUp: 'CommandOrControl+Alt+Up',
    volumeDown: 'CommandOrControl+Alt+Down'
  }
}

export interface DesktopState {
  settings: DesktopSettings
  startupSupported: boolean
  shortcutErrors: string[]
}

export type DesktopAction =
  | { type: 'toggle-engine' }
  | { type: 'toggle-mute-all' }
  | { type: 'volume-up' }
  | { type: 'volume-down' }

export type MixerBusId = 'bus-a' | 'bus-b'

export interface NoiseGateSettings {
  enabled: boolean
  thresholdDb: number
}

export interface CompressorSettings {
  enabled: boolean
  thresholdDb: number
  ratio: number
}

export interface MixerInputSettings {
  id: string
  deviceId: string
  label: string
  isPrimary: boolean
  enabled: boolean
  volume: number
  muted: boolean
  gate: NoiseGateSettings
  compressor: CompressorSettings
  routes: Record<MixerBusId, boolean>
}

export interface MixerSettings {
  inputs: MixerInputSettings[]
  outputBuses: Record<string, MixerBusId>
  recordBus: MixerBusId
}

export const MIXER_BUS_IDS: readonly MixerBusId[] = ['bus-a', 'bus-b']

export const DEFAULT_MIXER_SETTINGS: MixerSettings = {
  inputs: [],
  outputBuses: {},
  recordBus: 'bus-a'
}

export interface MixerInputMeter {
  id: string
  level: number
  reductionDb: number
}

export interface RecordingState {
  recording: boolean
  busId: MixerBusId
  elapsedSeconds: number
}
