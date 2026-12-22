import { app, BrowserWindow, ipcMain, Menu, session } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { IPC } from '../shared/ipc'
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type DeviceSettings
} from '../shared/types'

type SettingsData = { preferences: AppSettings }
type SettingsStore = import('electron-store').default<SettingsData>

const isDev = !app.isPackaged
let uiWindow: BrowserWindow | null = null
let engineWindow: BrowserWindow | null = null
let settingsStore: SettingsStore | null = null

function appPageUrl(windowName: 'ui' | 'engine'): string {
  if (isDev && process.env.ELECTRON_RENDERER_URL) {
    return `${process.env.ELECTRON_RENDERER_URL}/index.html${windowName === 'engine' ? '?engine=1' : ''}`
  }
  const pageUrl = pathToFileURL(join(__dirname, '../renderer/index.html'))
  if (windowName === 'engine') pageUrl.searchParams.set('engine', '1')
  return pageUrl.toString()
}

function createUiWindow(): void {
  uiWindow = new BrowserWindow({
    width: 1000,
    height: 650,
    minWidth: 800,
    minHeight: 520,
    title: 'OneTune',
    icon: join(__dirname, '../../icons/icon.ico'),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  void uiWindow.loadURL(appPageUrl('ui'))
}

function createEngineWindow(): void {
  engineWindow = new BrowserWindow({
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  })

  void engineWindow.loadURL(appPageUrl('engine'))
}

function isOwnAppUrl(url: string): boolean {
  if (url.startsWith('file://')) return true
  const rendererUrl = process.env.ELECTRON_RENDERER_URL
  if (!isDev || !rendererUrl) return false

  try {
    return new URL(url).origin === new URL(rendererUrl).origin
  } catch {
    return false
  }
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null)
  const appSession = session.defaultSession

  appSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const requestingUrl =
      'securityOrigin' in details && typeof details.securityOrigin === 'string'
        ? details.securityOrigin
        : ''
    const allowed =
      isOwnAppUrl(requestingUrl) &&
      (permission === 'media' || permission === 'speaker-selection')
    callback(allowed)
  })

  appSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    return (
      isOwnAppUrl(requestingOrigin) &&
      (permission === 'media' || permission === 'speaker-selection')
    )
  })

  registerSettingsIpc()
  ipcMainOnUiCommands()
  createUiWindow()
  createEngineWindow()
})

function ipcMainOnUiCommands(): void {
  ipcMain.on(IPC.uiToEngine, (event, command: unknown) => {
    if (engineWindow && !engineWindow.isDestroyed()) {
      engineWindow.webContents.send(IPC.uiToEngine, command)
    }
  })

  ipcMain.on(IPC.engineToUi, (_event, message: unknown) => {
    if (uiWindow && !uiWindow.isDestroyed()) {
      uiWindow.webContents.send(IPC.engineToUi, message)
    }
  })
}

function validSettings(value: unknown): value is AppSettings {
  if (!isRecord(value) || !('devices' in value)) {
    return false
  }
  if (
    !Array.isArray(value.devices) ||
    !isFiniteInRange(value.masterVolume, 0, 1)
  ) {
    return false
  }
  return value.devices.every(validDeviceSettings)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isFiniteInRange(value: unknown, min: number, max: number): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= min &&
    value <= max
  )
}

function validDeviceSettings(value: unknown): value is DeviceSettings {
  if (!isRecord(value)) return false
  const soundModes = ['normal', 'left-only', 'right-only', 'mono', 'swap', 'wide']
  const eqPresets = ['flat', 'bass-boost', 'vocal', 'bright', 'warm', 'custom']
  return (
    typeof value.deviceId === 'string' &&
    typeof value.label === 'string' &&
    typeof value.selected === 'boolean' &&
    isFiniteInRange(value.volume, 0, 1) &&
    typeof value.muted === 'boolean' &&
    isFiniteInRange(value.delayMs, 0, 1000) &&
    isFiniteInRange(value.bassDb, -12, 12) &&
    isFiniteInRange(value.trebleDb, -12, 12) &&
    typeof value.eqEnabled === 'boolean' &&
    Array.isArray(value.eqBands) &&
    value.eqBands.length === 10 &&
    value.eqBands.every((gain) => isFiniteInRange(gain, -12, 12)) &&
    typeof value.eqPreset === 'string' &&
    eqPresets.includes(value.eqPreset) &&
    typeof value.soundMode === 'string' &&
    soundModes.includes(value.soundMode) &&
    isFiniteInRange(value.balance, -1, 1) &&
    isFiniteInRange(value.surroundX, -1, 1) &&
    isFiniteInRange(value.surroundY, -1, 1) &&
    typeof value.limiterEnabled === 'boolean'
  )
}

function registerSettingsIpc(): void {
  ipcMain.handle(IPC.loadSettings, async () => {
    const store = await getSettingsStore()
    return store.get('preferences', DEFAULT_APP_SETTINGS)
  })

  ipcMain.handle(IPC.saveSettings, async (_event, settings: unknown) => {
    if (!validSettings(settings)) {
      throw new TypeError('Invalid OneTune settings payload.')
    }

    const store = await getSettingsStore()
    store.set('preferences', settings)
  })
}

async function getSettingsStore(): Promise<SettingsStore> {
  if (settingsStore) return settingsStore
  const { default: Store } = await import('electron-store')
  settingsStore = new Store<SettingsData>({
    name: 'settings',
    defaults: { preferences: DEFAULT_APP_SETTINGS }
  })
  return settingsStore
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createUiWindow()
})
