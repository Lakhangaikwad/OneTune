import {
  DEFAULT_DESKTOP_SETTINGS,
  type DesktopSettings,
  type ShortcutSettings
} from './types'

const SHORTCUT_MODIFIERS = new Set([
  'CommandOrControl',
  'CmdOrCtrl',
  'Control',
  'Ctrl',
  'Command',
  'Cmd',
  'Alt',
  'Option',
  'AltGr',
  'Shift',
  'Super',
  'Meta'
])

const VALID_SPECIAL_KEYS = new Set([
  'Up',
  'Down',
  'Left',
  'Right',
  'Space',
  'Tab',
  'Enter',
  'Return',
  'Escape',
  'Esc',
  'Backspace',
  'Delete',
  'Insert',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Plus',
  'VolumeUp',
  'VolumeDown',
  'VolumeMute',
  'MediaNextTrack',
  'MediaPreviousTrack',
  'MediaStop',
  'MediaPlayPause',
  'PrintScreen'
])

export function isValidShortcutAccelerator(value: string): boolean {
  const trimmed = value.trim()
  if (!trimmed) return false
  const parts = trimmed.split('+').map((part) => part.trim())
  if (parts.some((part) => !part)) return false

  const key = parts[parts.length - 1]!
  const modifiers = parts.slice(0, -1)

  if (SHORTCUT_MODIFIERS.has(key)) return false
  if (modifiers.some((mod) => !SHORTCUT_MODIFIERS.has(mod))) return false
  if (new Set(modifiers).size !== modifiers.length) return false

  const isSingleChar = /^[A-Za-z0-9]$/.test(key)
  const isFunctionKey = /^F([1-9]|1[0-9]|2[0-4])$/.test(key)
  const isMediaKey =
    key === 'VolumeUp' ||
    key === 'VolumeDown' ||
    key === 'VolumeMute' ||
    key === 'MediaNextTrack' ||
    key === 'MediaPreviousTrack' ||
    key === 'MediaStop' ||
    key === 'MediaPlayPause'

  if (!isSingleChar && !isFunctionKey && !VALID_SPECIAL_KEYS.has(key)) {
    return false
  }
  if (modifiers.length === 0 && !isFunctionKey && !isMediaKey) {
    return false
  }
  return true
}

function normalizeShortcut(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim()
  if (!trimmed) return ''
  return isValidShortcutAccelerator(trimmed) ? trimmed : fallback
}

export function normalizeDesktopSettings(input: unknown): DesktopSettings {
  const raw =
    typeof input === 'object' && input !== null
      ? (input as Partial<DesktopSettings>)
      : {}
  const rawShortcuts =
    typeof raw.shortcuts === 'object' && raw.shortcuts !== null
      ? (raw.shortcuts as Partial<ShortcutSettings>)
      : {}

  return {
    closeToTray:
      typeof raw.closeToTray === 'boolean'
        ? raw.closeToTray
        : DEFAULT_DESKTOP_SETTINGS.closeToTray,
    launchAtStartup:
      typeof raw.launchAtStartup === 'boolean'
        ? raw.launchAtStartup
        : DEFAULT_DESKTOP_SETTINGS.launchAtStartup,
    startMinimized:
      typeof raw.startMinimized === 'boolean'
        ? raw.startMinimized
        : DEFAULT_DESKTOP_SETTINGS.startMinimized,
    shortcutsEnabled:
      typeof raw.shortcutsEnabled === 'boolean'
        ? raw.shortcutsEnabled
        : DEFAULT_DESKTOP_SETTINGS.shortcutsEnabled,
    shortcuts: {
      toggleEngine: normalizeShortcut(
        rawShortcuts.toggleEngine,
        DEFAULT_DESKTOP_SETTINGS.shortcuts.toggleEngine
      ),
      toggleMuteAll: normalizeShortcut(
        rawShortcuts.toggleMuteAll,
        DEFAULT_DESKTOP_SETTINGS.shortcuts.toggleMuteAll
      ),
      volumeUp: normalizeShortcut(
        rawShortcuts.volumeUp,
        DEFAULT_DESKTOP_SETTINGS.shortcuts.volumeUp
      ),
      volumeDown: normalizeShortcut(
        rawShortcuts.volumeDown,
        DEFAULT_DESKTOP_SETTINGS.shortcuts.volumeDown
      )
    }
  }
}

export function findDuplicateShortcuts(shortcuts: ShortcutSettings): string[] {
  const seen = new Map<string, string[]>()
  const entries: Array<[keyof ShortcutSettings, string]> = [
    ['toggleEngine', shortcuts.toggleEngine],
    ['toggleMuteAll', shortcuts.toggleMuteAll],
    ['volumeUp', shortcuts.volumeUp],
    ['volumeDown', shortcuts.volumeDown]
  ]
  for (const [, rawValue] of entries) {
    const normalized = rawValue.trim().toLowerCase()
    if (!normalized) continue
    const list = seen.get(normalized) ?? []
    list.push(rawValue.trim())
    seen.set(normalized, list)
  }
  const duplicates: string[] = []
  for (const values of seen.values()) {
    if (values.length > 1) duplicates.push(values[0]!)
  }
  return duplicates
}

export function stepMasterVolume(current: number, delta: number): number {
  const safeCurrent = Number.isFinite(current) ? current : 0
  const safeDelta = Number.isFinite(delta) ? delta : 0
  const next = Math.round((safeCurrent + safeDelta) * 100) / 100
  return Math.min(1, Math.max(0, next))
}

export function shouldStartHidden(args: string[]): boolean {
  return args.some((arg) => arg === '--hidden')
}
