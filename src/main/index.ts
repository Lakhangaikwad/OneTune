import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  session,
  Tray
} from 'electron'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { IPC } from '../shared/ipc'
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_DESKTOP_SETTINGS,
  DEFAULT_MIXER_SETTINGS,
  type AppSettings,
  type DesktopAction,
  type DesktopSettings,
  type DesktopState,
  type DeviceSettings,
  type EngineStatus,
  type MixerSettings
} from '../shared/types'
import { normalizeMixerSettings } from '../engine/mixer'
import {
  findDuplicateShortcuts,
  isValidShortcutAccelerator,
  normalizeDesktopSettings,
  shouldStartHidden
} from '../shared/desktopSettings'

type SettingsData = {
  preferences: AppSettings
  desktop: DesktopSettings
  mixer: MixerSettings
}
type SettingsStore = import('electron-store').default<SettingsData>

const isDev = !app.isPackaged
const startHidden = shouldStartHidden(process.argv)

let uiWindow: BrowserWindow | null = null
let engineWindow: BrowserWindow | null = null
let tray: Tray | null = null
let settingsStore: SettingsStore | null = null
let desktopSettings: DesktopSettings = DEFAULT_DESKTOP_SETTINGS
let shortcutErrors: string[] = []
let engineRunning = false
let masterMuted = false
let isQuitting = false
let trayNoticeShown = false

function appIconPath(): string {
  return join(__dirname, '../../icons/icon.ico')
}

function appPageUrl(windowName: 'ui' | 'engine'): string {
  if (isDev && process.env.ELECTRON_RENDERER_URL) {
    return `${process.env.ELECTRON_RENDERER_URL}/index.html${windowName === 'engine' ? '?engine=1' : ''}`
  }
  const pageUrl = pathToFileURL(join(__dirname, '../renderer/index.html'))
  if (windowName === 'engine') pageUrl.searchParams.set('engine', '1')
  return pageUrl.toString()
}

function showUiWindow(): void {
  if (!uiWindow || uiWindow.isDestroyed()) {
    createUiWindow(false)
    return
  }
  if (uiWindow.isMinimized()) uiWindow.restore()
  uiWindow.show()
  uiWindow.focus()
}

function sendDesktopAction(action: DesktopAction): void {
  if (uiWindow && !uiWindow.isDestroyed()) {
    uiWindow.webContents.send(IPC.desktopAction, action)
  }
}

function buildDesktopState(): DesktopState {
  return {
    settings: desktopSettings,
    startupSupported: app.isPackaged,
    shortcutErrors
  }
}

function sendDesktopState(): void {
  if (uiWindow && !uiWindow.isDestroyed()) {
    uiWindow.webContents.send(IPC.desktopStateChanged, buildDesktopState())
  }
}

function syncLoginItem(): void {
  if (!app.isPackaged) return
  const args = desktopSettings.startMinimized ? ['--hidden'] : []
  app.setLoginItemSettings({
    openAtLogin: desktopSettings.launchAtStartup,
    path: process.execPath,
    args
  })
}

function readLoginItemEnabled(): boolean {
  if (!app.isPackaged) return false
  const args = desktopSettings.startMinimized ? ['--hidden'] : []
  return app.getLoginItemSettings({
    path: process.execPath,
    args
  }).openAtLogin
}

function registerGlobalShortcuts(): void {
  globalShortcut.unregisterAll()
  const errors: string[] = []

  if (!desktopSettings.shortcutsEnabled) {
    shortcutErrors = []
    return
  }

  const duplicates = findDuplicateShortcuts(desktopSettings.shortcuts)
  if (duplicates.length > 0) {
    errors.push(`Duplicate shortcut(s): ${duplicates.join(', ')}`)
  }

  const duplicateSet = new Set(duplicates.map((item) => item.toLowerCase()))
  const bindings: Array<{
    label: string
    accelerator: string
    action: DesktopAction
  }> = [
    {
      label: 'Start/Stop engine',
      accelerator: desktopSettings.shortcuts.toggleEngine,
      action: { type: 'toggle-engine' }
    },
    {
      label: 'Mute/Unmute all',
      accelerator: desktopSettings.shortcuts.toggleMuteAll,
      action: { type: 'toggle-mute-all' }
    },
    {
      label: 'Master volume up',
      accelerator: desktopSettings.shortcuts.volumeUp,
      action: { type: 'volume-up' }
    },
    {
      label: 'Master volume down',
      accelerator: desktopSettings.shortcuts.volumeDown,
      action: { type: 'volume-down' }
    }
  ]

  for (const binding of bindings) {
    const accelerator = binding.accelerator.trim()
    if (!accelerator) continue
    if (duplicateSet.has(accelerator.toLowerCase())) continue
    if (!isValidShortcutAccelerator(accelerator)) {
      errors.push(`${binding.label}: invalid shortcut "${accelerator}".`)
      continue
    }
    const registered = globalShortcut.register(accelerator, () => {
      sendDesktopAction(binding.action)
    })
    if (!registered) {
      errors.push(
        `${binding.label}: could not register "${accelerator}" (it may be in use by another app).`
      )
    }
  }

  shortcutErrors = errors
}

function updateTrayMenu(): void {
  if (!tray) return
  tray.setToolTip(
    `OneTune — ${engineRunning ? 'Engine running' : 'Engine stopped'}${masterMuted ? ' (Muted)' : ''}`
  )
  const menu = Menu.buildFromTemplate([
    {
      label: 'Show OneTune',
      click: () => showUiWindow()
    },
    { type: 'separator' },
    {
      label: engineRunning ? 'Stop engine' : 'Start engine',
      click: () => sendDesktopAction({ type: 'toggle-engine' })
    },
    {
      label: masterMuted ? 'Unmute all' : 'Mute all',
      click: () => sendDesktopAction({ type: 'toggle-mute-all' })
    },
    { type: 'separator' },
    {
      label: 'Start with Windows',
      type: 'checkbox',
      checked: desktopSettings.launchAtStartup,
      enabled: app.isPackaged,
      click: (menuItem) => {
        void updateDesktopSettings({
          ...desktopSettings,
          launchAtStartup: menuItem.checked
        })
      }
    },
    { type: 'separator' },
    {
      label: 'Quit OneTune',
      click: () => {
        isQuitting = true
        app.quit()
      }
    }
  ])
  tray.setContextMenu(menu)
}

function createTray(): void {
  if (tray) return
  const icon = nativeImage.createFromPath(appIconPath())
  tray = new Tray(icon.isEmpty() ? icon : icon.resize({ width: 16, height: 16 }))
  tray.on('click', () => showUiWindow())
  tray.on('double-click', () => showUiWindow())
  updateTrayMenu()
}

function createUiWindow(hidden: boolean): void {
  uiWindow = new BrowserWindow({
    width: 1000,
    height: 650,
    minWidth: 800,
    minHeight: 520,
    show: !hidden,
    title: 'OneTune',
    icon: appIconPath(),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  uiWindow.on('close', (event) => {
    if (!isQuitting && desktopSettings.closeToTray && tray) {
      event.preventDefault()
      uiWindow?.hide()
      if (!trayNoticeShown && process.platform === 'win32') {
        trayNoticeShown = true
        tray.displayBalloon({
          title: 'OneTune is still running',
          content: 'Audio routing stays active in the system tray. Right-click the icon to quit.'
        })
      }
    }
  })

  uiWindow.on('closed', () => {
    uiWindow = null
    if (engineWindow && !engineWindow.isDestroyed()) {
      engineWindow.close()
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

  engineWindow.on('closed', () => {
    engineWindow = null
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

async function updateDesktopSettings(next: unknown): Promise<DesktopState> {
  desktopSettings = normalizeDesktopSettings(next)
  const store = await getSettingsStore()
  store.set('desktop', desktopSettings)
  syncLoginItem()
  registerGlobalShortcuts()
  updateTrayMenu()
  sendDesktopState()
  return buildDesktopState()
}

function ipcMainOnUiCommands(): void {
  ipcMain.on(IPC.uiToEngine, (_event, command: unknown) => {
    if (engineWindow && !engineWindow.isDestroyed()) {
      engineWindow.webContents.send(IPC.uiToEngine, command)
    }
  })

  ipcMain.on(IPC.engineToUi, (_event, message: unknown) => {
    if (
      isRecord(message) &&
      message.type === 'status' &&
      isRecord(message.status) &&
      typeof message.status.running === 'boolean'
    ) {
      const nextRunning = (message.status as unknown as EngineStatus).running
      if (nextRunning !== engineRunning) {
        engineRunning = nextRunning
        updateTrayMenu()
      }
    }
    if (uiWindow && !uiWindow.isDestroyed()) {
      uiWindow.webContents.send(IPC.engineToUi, message)
    }
  })

  ipcMain.on(IPC.masterMuteState, (_event, muted: unknown) => {
    if (typeof muted !== 'boolean') return
    if (muted !== masterMuted) {
      masterMuted = muted
      updateTrayMenu()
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

  ipcMain.handle(IPC.loadDesktopState, async () => {
    return buildDesktopState()
  })

  ipcMain.handle(IPC.saveDesktopSettings, async (_event, settings: unknown) => {
    return updateDesktopSettings(settings)
  })

  ipcMain.handle(IPC.loadMixerSettings, async () => {
    const store = await getSettingsStore()
    return normalizeMixerSettings(store.get('mixer', DEFAULT_MIXER_SETTINGS))
  })

  ipcMain.handle(IPC.saveMixerSettings, async (_event, mixer: unknown) => {
    const normalized = normalizeMixerSettings(mixer)
    const store = await getSettingsStore()
    store.set('mixer', normalized)
  })

  ipcMain.handle(
    IPC.saveRecording,
    async (_event, bytes: unknown, suggestedName: unknown) => {
      let buffer: Buffer
      if (bytes instanceof ArrayBuffer) {
        buffer = Buffer.from(bytes)
      } else if (ArrayBuffer.isView(bytes)) {
        buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      } else {
        throw new TypeError('Invalid recording audio buffer.')
      }
      const safeName =
        typeof suggestedName === 'string' && suggestedName.trim()
          ? suggestedName.trim()
          : 'onetune-mix.webm'
      const result = uiWindow && !uiWindow.isDestroyed()
        ? await dialog.showSaveDialog(uiWindow, {
            title: 'Save recording',
            defaultPath: safeName,
            filters: [{ name: 'WebM audio', extensions: ['webm'] }]
          })
        : await dialog.showSaveDialog({
            title: 'Save recording',
            defaultPath: safeName,
            filters: [{ name: 'WebM audio', extensions: ['webm'] }]
          })
      if (result.canceled || !result.filePath) return null
      await writeFile(result.filePath, buffer)
      return result.filePath
    }
  )
}

async function getSettingsStore(): Promise<SettingsStore> {
  if (settingsStore) return settingsStore
  const { default: Store } = await import('electron-store')
  settingsStore = new Store<SettingsData>({
    name: 'settings',
    defaults: {
      preferences: DEFAULT_APP_SETTINGS,
      desktop: DEFAULT_DESKTOP_SETTINGS,
      mixer: normalizeMixerSettings(DEFAULT_MIXER_SETTINGS)
    }
  })
  return settingsStore
}

const hasSingleInstanceLock = app.requestSingleInstanceLock()

if (!hasSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    showUiWindow()
  })

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null)
    const appSession = session.defaultSession

    appSession.setPermissionRequestHandler((_webContents, permission, callback, details) => {
      const requestingUrl =
        'securityOrigin' in details && typeof details.securityOrigin === 'string'
          ? details.securityOrigin
          : ''
      const allowed =
        isOwnAppUrl(requestingUrl) &&
        (permission === 'media' || permission === 'speaker-selection')
      callback(allowed)
    })

    appSession.setPermissionCheckHandler((_webContents, permission, requestingOrigin) => {
      return (
        isOwnAppUrl(requestingOrigin) &&
        (permission === 'media' || permission === 'speaker-selection')
      )
    })

    const store = await getSettingsStore()
    desktopSettings = normalizeDesktopSettings(
      store.get('desktop', DEFAULT_DESKTOP_SETTINGS)
    )
    if (app.isPackaged) {
      desktopSettings = {
        ...desktopSettings,
        launchAtStartup: readLoginItemEnabled()
      }
    }

    registerSettingsIpc()
    ipcMainOnUiCommands()
    createTray()
    registerGlobalShortcuts()
    createUiWindow(startHidden && desktopSettings.startMinimized)
    createEngineWindow()
  })
}

app.on('before-quit', () => {
  isQuitting = true
  if (engineWindow && !engineWindow.isDestroyed()) {
    engineWindow.destroy()
    engineWindow = null
  }
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  if (tray) {
    tray.destroy()
    tray = null
  }
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createUiWindow(false)
    createEngineWindow()
  }
})
