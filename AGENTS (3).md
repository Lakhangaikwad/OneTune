# AGENTS.md: OneTune

This file is the source of truth for coding agents. Read all of it before changing code.

## 1. Project

Name: **OneTune** (package name `onetune`, product and window title `OneTune`).

OneTune is a personal desktop app that takes one audio source and plays it on several outputs at once (Bluetooth, USB, 3.5 mm, HDMI), in sync, with per-device and master volume.

- Platform: Windows 10/11 only for now. Do not add macOS or Linux code yet.
- Users: one person on one PC. No server, database, accounts, or telemetry.
- Out of scope: PC-to-PC streaming, writing audio drivers, mobile.

## 2. Stack

- Electron, React, TypeScript (strict mode)
- electron-vite for build, Zustand for UI state, electron-store for settings
- Web Audio API for the audio engine
- Vitest for tests, ESLint and Prettier
- electron-builder for the installer (code signing is optional for personal use)

Use current stable versions, check their docs before using an API, and pin exact versions.

## 3. Audio design

### Capture
The user sets **CABLE Input (VB-Audio Virtual Cable)** as the Windows default output. The engine records **CABLE Output** with `getUserMedia`:

```ts
audio: {
  deviceId: { exact: cableOutputId },
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
  channelCount: 2,
  sampleRate: 48000,
}
```

- VB-CABLE is installed by the user. Never download or install drivers.
- The web APIs cannot change the Windows default device. In the MVP, detect whether it is set correctly and show instructions. Automating it needs a native helper, which is a later task that needs approval.
- If VB-CABLE is missing, show setup steps with a link to https://vb-audio.com/Cable/

### Output
One `AudioContext` (48000 Hz) per selected device, routed with `setSinkId`:

```
MediaStreamSource -> soundMode -> bass/treble -> 10-band EQ -> spatial -> balance
  -> DelayNode -> deviceGain -> masterGain -> limiter -> analyser -> destination
```

- MVP builds only source, delay, deviceGain, masterGain, and analyser. Leave clear insertion points for the rest.
- Every chain must contain the same processing nodes (neutral or bypassed when unused), so that effects do not put devices out of sync. Measure any latency an effect adds.
- Master volume is one value applied to every chain's `masterGain`.
- Create the delay with `createDelay(2)`. The UI range is 0 to 1000 ms.
- Ramp gain and delay changes to avoid clicks.
- Never list CABLE devices as outputs (this would cause a feedback loop).
- Hide Bluetooth "Hands-Free" endpoints.

## 4. Process architecture

| Part | Responsibility |
|---|---|
| Main process | Windows, tray, settings, IPC routing, permissions |
| Engine renderer (hidden window) | All Web Audio code. `backgroundThrottling: false` |
| UI renderer | React only. No audio processing |
| Preload | Small typed API through `contextBridge` |

- `contextIsolation: true`, `nodeIntegration: false`, sandbox on.
- Allow media permission only for the app's own pages. It is needed to see device names.
- UI and engine talk only through typed messages defined in `src/shared`.
- Keep the engine behind an `AudioEngine` interface so a native WASAPI module can replace it.

Suggested layout:

```
src/
  main/       app lifecycle, windows, tray, store
  preload/
  engine/     device manager, capture, output chain, sync
  renderer/   React components and stores
  shared/     IPC types, constants
tests/
```

## 5. Requirements

### MVP
| ID | Requirement | Done when |
|---|---|---|
| F1 | List outputs, update on plug or unplug | List changes without restart |
| F2 | Select at least 4 outputs | All selected devices play |
| F3 | Start and stop sharing | Stop releases all devices; setup warning if default is wrong |
| F4 | Device and master volume and mute | Changes are live with no clicks |
| F5 | Delay per device, 0 to 1000 ms | Change is audible while playing |
| F6 | Live waveform and level meter for each device and for master | Both move with audio and reflect volume and mute |
| F7 | Test tone per device | Only that device plays it |

Settings persist between launches. Match devices by id, then by label if the id changed.

### Sound controls (Phase 3)
| ID | Requirement | Done when |
|---|---|---|
| S1 | Dedicated bass and treble controls per device, -12 to +12 dB, with reset | Changes are live with no clicks |
| S2 | 10-band EQ per device with presets and bypass | Settings persist |
| S3 | Sound mode per device (see section 12) | Each mode passes a left/right test tone check |
| S4 | Surround pad per device (see section 12) | Dragging the puck moves the sound; center sounds like the original |
| S5 | Limiter on each output | Full bass boost does not clip |

### Later (do not build until asked)
- Sync (Phase 2): microphone chirp calibration, drift correction, reconnect handling.
- Release (Phase 4): tray, start with Windows, global shortcuts.
- Mixer (Phase 5): several input strips, routing matrix to buses, compressor, noise gate, recorder.

## 6. Targets
- Devices within 20 ms of each other after adjustment
- 2 hours of playback with no dropouts or growing drift
- Under 50 ms added on wired devices before sync delay
- Under 5% CPU with 4 outputs

## 7. Phases

Do one phase at a time. Stop at the end of each and wait for the user's test results.

- [x] **Phase 0, spike:** medium Electron window that captures CABLE Output and plays to chosen devices with a delay slider each. Log `baseLatency`, `outputLatency`, and context clocks. The user waived the 60-minute soak test for this spike.
- [x] **Phase 1, MVP:** project structure, F1 to F7, settings, tests.
- [x] **Phase 2, sync:** calibration, drift correction, reconnect handling.
- [x] **Phase 3, sound controls:** S1 to S5, balance, device presets.
- [x] **Phase 4, release:** tray, startup, shortcuts, installer.
- [x] **Phase 5, mixer:** mixer features.

Calibration (Phase 2): play a chirp on one device at a time, record with a microphone, find each arrival time by cross-correlation, then set `delay = slowest - this device`.

## 8. Commands

Create these in `package.json` during Phase 0:

```
npm run dev        # run the app
npm run test       # unit tests
npm run lint
npm run typecheck
npm run build      # installer
```

## 9. Working rules

- Before each task, give a short plan. Make small commits with clear messages.
- Run `typecheck`, `lint`, and `test` before saying a task is done.
- Unit test pure logic: delay math, cross-correlation, device filtering and matching, settings.
- You cannot hear audio or pair devices. Never claim sound, sync, or latency works. Give the user exact manual test steps and wait for results.
- Ask before adding a dependency, a native module, or changing this design.
- Handle errors visibly: device removed, `setSinkId` fails, capture denied, cable missing.
- Do not copy code from reference projects unless their license allows it.
- Update the checkboxes and section 11 as you work.

## 10. Manual test checklist
- Wired + Bluetooth together
- Two identical and two different Bluetooth models
- USB + HDMI
- Unplug, reconnect, sleep and resume
- Change the Windows default device during playback
- 44.1 kHz and 48 kHz devices together

Known limits: Bluetooth cannot be sped up, only other devices delayed. The number of simultaneous Bluetooth devices depends on the adapter. The app does not control the Bluetooth codec. Added delay can affect video lip sync.

## 11. Decisions and notes
- 2026-12-22: Phase 0 implementation started using this file as the sole source of truth. The visible window is medium-sized, approximately 1000 x 650 pixels. Exact dependency versions are pinned in package.json.
- 2026-12-22: Phase 0 code and installer build completed. The app launched in development mode and the renderer returned HTTP 200.
- 2026-12-22: User reports no errors while testing headphones and a speaker. Reported `baseLatency` was 10 ms and `outputLatency` was 41-44 ms; clock readings advanced normally during the reported sample. The user waived the 60-minute soak test. These measurements do not establish acoustic synchronization, and separately created context clocks are not directly comparable.
- 2026-12-22: Phase 1 implementation added output-specific speaker-selection permission, serialized start/stop cleanup with visible per-output errors, device/master volume and mute, meters and waveforms, isolated test tones, hot-plug list refresh, and persisted device settings. The native application menu is hidden. Typecheck, lint, tests, installer build, and `npm run dev` startup passed.
- 2026-12-22: User reported echo immediately after starting. Fixed the Windows default-output check to require the enumerated `default` output itself to identify as CABLE Input, removed the special `default` alias from selectable outputs, and matched the development permission allowlist to electron-vite's active origin including alternate-port fallback.
- 2026-12-22: User's follow-up (isolated test tone clean, shared audio echoed) revealed a persisted `default` sink selection could survive filtering and still reach the engine. UI now starts only currently listed outputs; the engine rejects stale/hidden IDs, and settings reconciliation drops the alias. User later confirmed everything works perfectly, accepting Phase 1.
- 2026-12-22: User reports all audio is now working perfectly, accepting Phase 1. Console-layout redesign is deferred until Phases 2 and 3 are complete and tested, as requested.
- 2026-12-22: Phase 2 implementation adds microphone chirp calibration, correlation-based arrival detection, per-output delay adjustment, clock drift correction, and selected-output reconnect handling. Typecheck, lint, 16 unit tests, production build/installer build, and development startup passed.
- 2026-12-22: User reports calibration succeeded and outputs are in sync, accepting Phase 2. Mixer-console redesign remains a separate follow-up.
- 2026-12-22: Phase 3 adds per-device bass/treble, a persistent 10-band EQ with presets and bypass, sound modes, balance, a keyboard-accessible HRTF surround-pad prototype, and an optional compressor limiter. Legacy device settings migrate to neutral sound defaults. Typecheck, lint, 21 tests, production/installer build, dev startup, and renderer UI smoke test passed.
- 2026-12-22: User reports Phase 3 sound controls work as expected. Fixed the surround-pad crosshair so the horizontal and vertical lines stay inside the pad; verified its rendered appearance. Phase 3 accepted. Mixer-console redesign remains a separate follow-up.
- 2026-12-22: Implemented the requested mixer-console UI: compact source/status header, master volume at the top, source strip left, up to four output strips without horizontal scrolling at 1000 x 650, master strip right, colored route switches, per-strip controls, and a shared delay timeline. Added a silent capture-analyser tap for the source waveform and bundled Archivo under OFL. Visual validation confirmed the 4-output layout fits the default viewport; typecheck, lint, 21 tests, and installer build pass. Manual Electron audio/interaction retest remains pending.
- 2026-12-22: Applied a renderer-only console refinement: flat strips and sentence-case labels, dB-ticked horizontal faders, wheel/keyboard rotary control, visible EQ, hidden surround pad, and remove/restore output controls. The level meter now sits below each waveform with a more sensitive dB scale and rising green/amber/red thresholds; waveform amplitude is visually amplified only. No engine or IPC code was changed.
- 2026-12-22: Added Day, Night, and Moderate renderer themes; moved the source monitor into the header; moved mute beside the route switch and remove beside the device name; added Bluetooth, cast, headphone, and display icons; and moved delay alignment into a header-opened modal. Master bass, treble, and EQ now compose additively with each output's settings, clamped to ±12 dB while preserving saved per-output values. This uses the existing apply-settings path; no engine or IPC code changed.
- 2026-12-22: Brightened the Night palette, softened control and dialog corners, and added a visible accent fill to the volume faders based on their current dB position. Renderer-only.
- 2026-12-22: Removed the volume thumb's white border and full-slider outline; keyboard focus is indicated by a small channel-accent ring at the thumb. Narrowed console-strip scrollbars and renamed the start/stop labels and running status to refer to the engine. Start/stop behavior is unchanged.
- 2026-12-22: Used the supplied light/dark app-icon assets for the renderer brand mark; configured `icons/icon.ico` as the Windows build and visible BrowserWindow icon; and added it as the renderer favicon. The remaining inline SVGs represent individual controls and device types not present in the app-icon set.
- 2026-12-22: Fixed orphaned hidden engine window keeping audio running and locking Chromium's GPU disk cache after closing the UI window (`uiWindow.on('closed')` now closes `engineWindow`, `before-quit` destroys it, and `app.requestSingleInstanceLock()` prevents duplicate instances). Fixed `applySettings` to sync live output chains when route switches or Remove are toggled while running, avoid re-ramping unchanged audio parameters, clone device settings, guard empty-label reconnect matching, fix `finishTestTone(oscillator)` so an earlier stopped oscillator cannot cancel a newer test tone, and warn when testing a muted/0% output. Fixed Master EQ so bypassed per-device EQ curves do not leak back in when Master EQ is turned on, and cleared stale meters/waveforms on stop/deselect. Typecheck, lint, and 25 unit tests pass; manual audio retest pending.
- 2026-12-22: User confirmed the control/lifecycle fixes work. Implemented Phase 4 release features: Windows system tray (show, start/stop engine, mute/unmute all, start with Windows toggle, quit, and close-to-tray with first-time balloon), Windows startup registration for packaged builds (`--hidden` launch flag supported), customizable global shortcuts with duplicate/conflict reporting, an App settings dialog matching the console theme, pure helpers and unit tests in `src/shared/desktopSettings.ts` and `tests/desktopSettings.test.ts`, and interactive NSIS installer options in `package.json`. Typecheck, lint, 30 unit tests, and `dist/OneTune Setup 1.0.0.exe` installer build passed. Manual test of tray, startup, global shortcuts, and installer remains pending.
- 2026-12-22: Replaced the Settings gear with a Material Icons (MUI) SVG path, added matching Material icons across header/toolbar/dialog controls (without adding `@mui/icons-material`), and converted the theme dropdown into a compact three-button segmented icon switch (Day, Moderate, Night).
- 2026-12-22: Implemented Phase 5 mixer features in a dedicated Mixer dialog (`src/renderer/MixerDialog.tsx`) and internal 48 kHz mixer `AudioContext`: multiple input strips (primary CABLE Output + optional microphones/line-ins), Input × Bus routing matrix (Bus A and Bus B) with live output bus assignment, per-input noise gate (`src/engine/gate-processor.js` AudioWorklet), per-input compressor with wet/dry bypass and live gain-reduction meter, and a Bus WebM recorder saving via native Windows save dialog. Pure helpers and unit tests live in `src/engine/mixer.ts` and `tests/mixer.test.ts`. Typecheck, lint, 35 unit tests, and Vite production build pass. Manual audio/sync/latency/recording verification remains pending.

## 12. Sound features

### Bass and treble
Bass is a `lowshelf` filter near 150 Hz. Treble is a `highshelf` filter near 4 kHz. Both are separate from the 10-band EQ.

### Sound modes
Build one 2x2 channel matrix (`ChannelSplitter`, four gains, `ChannelMerger`) and switch its values with short ramps.

| Mode | Left output | Right output |
|---|---|---|
| Normal | L | R |
| Left side only | (L+R)/2 | silent |
| Right side only | silent | (L+R)/2 |
| Mono | (L+R)/2 | (L+R)/2 |
| Swap sides | R | L |
| Wide | M + 1.5S | M - 1.5S |

M = (L+R)/2 and S = (L-R)/2.

### Surround pad
A small square with a draggable puck: horizontal is left/right, vertical is front/back. Outputs are stereo, so this is a virtual effect, not true 5.1 surround.
- Start with `PannerNode` using the `HRTF` model, placing the two channels as virtual speakers around the listener.
- At center, bypass the effect.
- Works best on headphones. Support arrow keys, and double-click to reset.
- Prototype it first and let the user judge the sound before finishing the UI.

### Waveforms
- A scrolling view of the last 5 seconds, drawn on canvas. The source is live, so there is no track progress bar or beat detection.
- The engine sends min/max peaks to the UI about 30 times a second, never raw audio. Pause drawing when the window is hidden.
- Each device uses its own analyser. Master shows the source with master volume applied.
- It shows what the app sends, not what the device actually plays.

### Limiter
`DynamicsCompressorNode` adds a little latency and applies automatic makeup gain. Test it, and use an `AudioWorklet` limiter if it changes loudness.

## 13. UI design

Style: a flat studio console with Day, Night, and Moderate themes. Use softly rounded 7-12 px corners on controls and the alignment panel, thin strip dividers and spacing, no floating cards, gradients, or shadows.

Layout: compact header with name, source monitor, master volume, theme, and start/stop. Put one strip per output device followed by Master; fit four output strips without horizontal scrolling at the default 1000 x 650 window size. Put the source waveform and level monitor in the header, not in a separate strip. Each output strip shows its name and remove action, route switch with mute beside it, device-type icon, waveform with level meter below, bass/treble knobs, horizontal dB fader, sound mode, always-visible EQ controls, test tone, and limiter. Keep the surround pad hidden. Removing a strip also unroutes it; the compact Add output control restores hidden strips without selecting them. Put output alignment behind a top button in a modal panel. Master has its own bass, treble, and EQ controls; these add to each output's settings and clamp to the existing ±12 dB range without overwriting per-output tuning. Keep sync calibration compact.

| Token | Value |
|---|---|
| Night background | `#252D31` |
| Moderate background | `#303638` |
| Day background | `#F0F1EC` |
| Strip surface | transparent, separated with `#566368` rules |
| Raised surface | `#354045` |
| Text | `#F0F3F0` |
| Muted text | `#C0C9CA` |
| Device colors | `#75D7BC`, `#F2C46E`, `#B1AEF2`, `#F18D84` |

- Each device keeps its color on its edge rule, dB fader, delay handle, and waveform. Level meters use green, amber, and red thresholds as level rises.
- Font: Archivo, bundled locally under its SIL Open Font License, with tabular numbers.
- Sentence case labels at a minimum 13 px. No gradients, glass blur, neon glow, shadows, or emoji icons. Use the supplied light/dark app-icon assets for the brand mark and Windows executable; retain inline SVGs for individual control and device glyphs not supplied as separate assets.
- Fader labels use a -60 to 0 dB scale; rotary controls support pointer, keyboard, and scroll wheel. Show each control's current value.
- The volume fader track highlights the current dB position with a visible accent fill.
- Meter and waveform sensitivity adjustments are visual only. Do not describe the level meter as beat detection.
- Use restrained transitions for route switches and controls. Animate waveforms and user actions only.
- Design empty and error states. Keep keyboard focus visible; indicate volume-fader focus with a small channel-accent marker at the thumb, not an outline around the whole slider. Keep strip scrollbars narrow.

## References (ideas only)
- https://github.com/maayaranai/double-headphones
- https://apps.microsoft.com/detail/9phqf76sp888 (PairPlay)
- https://vb-audio.com/Voicemeeter/ (mixer concept)
