import { contextBridge, ipcRenderer } from 'electron'
import type { AppSettings } from '../shared/types'
import type { EngineCommand } from '../shared/ipc'
import { IPC } from '../shared/ipc'

const api = {
  loadSettings(): Promise<AppSettings> {
    return ipcRenderer.invoke(IPC.loadSettings) as Promise<AppSettings>
  },
  saveSettings(settings: AppSettings): Promise<void> {
    return ipcRenderer.invoke(IPC.saveSettings, settings) as Promise<void>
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
