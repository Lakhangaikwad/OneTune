import { app, BrowserWindow, ipcMain, session } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { IPC } from '../shared/ipc'

const isDev = !app.isPackaged
let uiWindow: BrowserWindow | null = null
let engineWindow: BrowserWindow | null = null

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

  engineWindow.webContents.on('did-finish-load', () => {
    uiWindow?.webContents.send(IPC.engineToUi, {
      type: 'engine-ready'
    })
  })
}

function isOwnAppUrl(url: string): boolean {
  return url.startsWith('file://') || url.startsWith('http://localhost:')
}

app.whenReady().then(() => {
  const appSession = session.defaultSession

  appSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const requestingUrl =
      'securityOrigin' in details && typeof details.securityOrigin === 'string'
        ? details.securityOrigin
        : ''
    const allowed =
      isOwnAppUrl(requestingUrl) && permission === 'media'
    callback(allowed)
  })

  appSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    return (
      isOwnAppUrl(requestingOrigin) && permission === 'media'
    )
  })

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

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createUiWindow()
})
