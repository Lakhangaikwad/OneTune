import type { AppSettings, MixerBusId, MixerSettings } from './types'

export const IPC = {
  uiToEngine: 'onetune:ui-to-engine',
  engineToUi: 'onetune:engine-to-ui',
  loadSettings: 'onetune:load-settings',
  saveSettings: 'onetune:save-settings',
  loadMixerSettings: 'onetune:load-mixer-settings',
  saveMixerSettings: 'onetune:save-mixer-settings',
  saveRecording: 'onetune:save-recording',
  loadDesktopState: 'onetune:load-desktop-state',
  saveDesktopSettings: 'onetune:save-desktop-settings',
  desktopAction: 'onetune:desktop-action',
  desktopStateChanged: 'onetune:desktop-state-changed',
  masterMuteState: 'onetune:master-mute-state'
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
  | { type: 'apply-mixer-settings'; mixer: MixerSettings }
  | { type: 'start-recording'; busId: MixerBusId }
  | { type: 'stop-recording' }
