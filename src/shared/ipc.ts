import type { AppSettings } from './types'

export const IPC = {
  uiToEngine: 'onetune:ui-to-engine',
  engineToUi: 'onetune:engine-to-ui',
  loadSettings: 'onetune:load-settings',
  saveSettings: 'onetune:save-settings'
} as const

export type EngineCommand =
  | { type: 'refresh-devices' }
  | { type: 'start'; outputIds: string[] }
  | { type: 'stop' }
  | { type: 'set-delay'; deviceId: string; milliseconds: number }
  | { type: 'set-volume'; deviceId: string; volume: number }
  | { type: 'set-mute'; deviceId: string; muted: boolean }
  | { type: 'set-master-volume'; volume: number }
  | { type: 'test-tone'; deviceId: string }
  | { type: 'calibrate'; deviceIds: string[]; microphoneId: string }
  | { type: 'apply-settings'; settings: AppSettings }
