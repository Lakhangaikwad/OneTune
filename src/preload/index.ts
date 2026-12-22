import { contextBridge, ipcRenderer } from 'electron'
import type {
  AppSettings,
  DesktopAction,
  DesktopSettings,
  DesktopState,
  MixerSettings
} from '../shared/types'
import type { EngineCommand } from '../shared/ipc'
import { IPC } from '../shared/ipc'

const api = {
  loadSettings(): Promise<AppSettings> {
    return ipcRenderer.invoke(IPC.loadSettings) as Promise<AppSettings>
  },
  saveSettings(settings: AppSettings): Promise<void> {
    return ipcRenderer.invoke(IPC.saveSettings, settings) as Promise<void>
  },
  loadMixerSettings(): Promise<MixerSettings> {
    return ipcRenderer.invoke(IPC.loadMixerSettings) as Promise<MixerSettings>
  },
  saveMixerSettings(mixer: MixerSettings): Promise<void> {
    return ipcRenderer.invoke(IPC.saveMixerSettings, mixer) as Promise<void>
  },
  saveRecording(bytes: ArrayBuffer, suggestedName: string): Promise<string | null> {
    return ipcRenderer.invoke(IPC.saveRecording, bytes, suggestedName) as Promise<string | null>
  },
  loadDesktopState(): Promise<DesktopState> {
    return ipcRenderer.invoke(IPC.loadDesktopState) as Promise<DesktopState>
  },
  saveDesktopSettings(settings: DesktopSettings): Promise<DesktopState> {
    return ipcRenderer.invoke(IPC.saveDesktopSettings, settings) as Promise<DesktopState>
  },
  sendMasterMuteState(muted: boolean): void {
    ipcRenderer.send(IPC.masterMuteState, muted)
  },
  onDesktopAction(listener: (action: DesktopAction) => void): () => void {
    const handler = (_event: Electron.IpcRendererEvent, action: DesktopAction) => listener(action)
    ipcRenderer.on(IPC.desktopAction, handler)
    return () => ipcRenderer.removeListener(IPC.desktopAction, handler)
  },
  onDesktopStateChanged(listener: (state: DesktopState) => void): () => void {
    const handler = (_event: Electron.IpcRendererEvent, state: DesktopState) => listener(state)
    ipcRenderer.on(IPC.desktopStateChanged, handler)
    return () => ipcRenderer.removeListener(IPC.desktopStateChanged, handler)
  },
  sendEngineCommand(command: EngineCommand): void {
    ipcRenderer.send(IPC.uiToEngine, command)
  },
  onEngineCommand(listener: (command: EngineCommand) => void): () => void {
    const handler = (_event: Electron.IpcRendererEvent, command: EngineCommand) => listener(command)
    ipcRenderer.on(IPC.uiToEngine, handler)
    return () => ipcRenderer.removeListener(IPC.uiToEngine, handler)
  },
  sendEngineMessage(message: unknown): void {
    ipcRenderer.send(IPC.engineToUi, message)
  },
  onEngineMessage(listener: (message: unknown) => void): () => void {
    const handler = (_event: Electron.IpcRendererEvent, message: unknown) => listener(message)
    ipcRenderer.on(IPC.engineToUi, handler)
    return () => ipcRenderer.removeListener(IPC.engineToUi, handler)
  }
}

contextBridge.exposeInMainWorld('onetune', api)

declare global {
  interface Window {
    onetune: typeof api
  }
}
