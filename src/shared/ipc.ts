export const IPC = {
  uiToEngine: 'onetune:ui-to-engine',
  engineToUi: 'onetune:engine-to-ui'
} as const

export type EngineCommand =
  | { type: 'refresh-devices' }
  | { type: 'start'; outputIds: string[] }
  | { type: 'stop' }
  | { type: 'set-delay'; deviceId: string; milliseconds: number }
