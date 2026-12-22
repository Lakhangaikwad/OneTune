import { describe, expect, it } from 'vitest'
import { DEFAULT_DESKTOP_SETTINGS } from '../src/shared/types'
import {
  findDuplicateShortcuts,
  isValidShortcutAccelerator,
  normalizeDesktopSettings,
  shouldStartHidden,
  stepMasterVolume
} from '../src/shared/desktopSettings'

describe('desktop settings helpers', () => {
  it('validates Electron shortcut accelerators', () => {
    expect(isValidShortcutAccelerator('CommandOrControl+Alt+E')).toBe(true)
    expect(isValidShortcutAccelerator('Ctrl+Shift+Up')).toBe(true)
    expect(isValidShortcutAccelerator('F8')).toBe(true)
    expect(isValidShortcutAccelerator('MediaPlayPause')).toBe(true)

    expect(isValidShortcutAccelerator('')).toBe(false)
    expect(isValidShortcutAccelerator('CommandOrControl+Alt')).toBe(false)
    expect(isValidShortcutAccelerator('E')).toBe(false)
    expect(isValidShortcutAccelerator('Ctrl+Ctrl+E')).toBe(false)
    expect(isValidShortcutAccelerator('Ctrl+NotAKey')).toBe(false)
  })

  it('normalizes missing and invalid desktop settings while allowing blank shortcuts', () => {
    const normalized = normalizeDesktopSettings({
      closeToTray: 'yes',
      launchAtStartup: true,
      startMinimized: false,
      shortcuts: {
        toggleEngine: '   ',
        toggleMuteAll: 'InvalidKey',
        volumeUp: 'Ctrl+Alt+Up'
      }
    })

    expect(normalized).toEqual({
      closeToTray: DEFAULT_DESKTOP_SETTINGS.closeToTray,
      launchAtStartup: true,
      startMinimized: false,
      shortcutsEnabled: DEFAULT_DESKTOP_SETTINGS.shortcutsEnabled,
      shortcuts: {
        toggleEngine: '',
        toggleMuteAll: DEFAULT_DESKTOP_SETTINGS.shortcuts.toggleMuteAll,
        volumeUp: 'Ctrl+Alt+Up',
        volumeDown: DEFAULT_DESKTOP_SETTINGS.shortcuts.volumeDown
      }
    })
  })

  it('detects duplicate shortcuts case-insensitively and ignores blank values', () => {
    expect(
      findDuplicateShortcuts({
        toggleEngine: 'CommandOrControl+Alt+E',
        toggleMuteAll: 'commandorcontrol+alt+e',
        volumeUp: '',
        volumeDown: ''
      })
    ).toEqual(['CommandOrControl+Alt+E'])
  })

  it('steps and clamps master volume without floating-point drift', () => {
    expect(stepMasterVolume(0.1, 0.2)).toBe(0.3)
    expect(stepMasterVolume(0.98, 0.05)).toBe(1)
    expect(stepMasterVolume(0.02, -0.05)).toBe(0)
    expect(stepMasterVolume(Number.NaN, 0.1)).toBe(0.1)
  })

  it('detects the hidden startup launch flag', () => {
    expect(shouldStartHidden(['OneTune.exe', '--hidden'])).toBe(true)
    expect(shouldStartHidden(['OneTune.exe'])).toBe(false)
  })
})
