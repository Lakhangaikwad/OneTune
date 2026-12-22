import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent
} from 'react'
import type { EngineCommand } from '../shared/ipc'
import type {
  AppSettings,
  AudioDevice,
  DeviceMeter,
  DeviceSettings,
  EqPreset,
  EngineStatus,
  LatencyRecord,
  SoundMode
} from '../shared/types'
import {
  createDefaultDeviceSettings,
  reconcileDeviceSettings
} from '../engine/deviceSettings'
import { EQ_BAND_FREQUENCIES, EQ_PRESETS } from '../engine/soundControls'
import './app.css'

const initialStatus: EngineStatus = {
  running: false,
  busy: false,
  captureId: null,
  selectedOutputIds: [],
  error: null,
  cableOutputFound: false,
  cableInputFound: false,
  defaultOutputLooksCorrect: false
}

interface WaveSample {
  min: number
  max: number
}

const EQ_PRESET_NAMES: EqPreset[] = [
  'flat',
  'bass-boost',
  'vocal',
  'bright',
  'warm',
  'custom'
]

const SOUND_MODES: Array<{ value: SoundMode; label: string }> = [
  { value: 'normal', label: 'Normal' },
  { value: 'left-only', label: 'Left side only' },
  { value: 'right-only', label: 'Right side only' },
  { value: 'mono', label: 'Mono' },
  { value: 'swap', label: 'Swap sides' },
  { value: 'wide', label: 'Wide' }
]

function isEqPreset(value: string): value is EqPreset {
  return EQ_PRESET_NAMES.some((preset) => preset === value)
}

function SurroundPad({
  x,
  y,
  onChange
}: {
  x: number
  y: number
  onChange: (x: number, y: number) => void
}) {
  const padRef = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)

  function updateFromPointer(event: ReactPointerEvent<HTMLDivElement>): void {
    const bounds = padRef.current?.getBoundingClientRect()
    if (!bounds) return
    onChange(
      Math.min(1, Math.max(-1, ((event.clientX - bounds.left) / bounds.width) * 2 - 1)),
      Math.min(1, Math.max(-1, ((event.clientY - bounds.top) / bounds.height) * 2 - 1))
    )
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>): void {
    const step = event.shiftKey ? 0.1 : 0.04
    if (event.key === 'ArrowLeft') onChange(Math.max(-1, x - step), y)
    else if (event.key === 'ArrowRight') onChange(Math.min(1, x + step), y)
    else if (event.key === 'ArrowUp') onChange(x, Math.max(-1, y - step))
    else if (event.key === 'ArrowDown') onChange(x, Math.min(1, y + step))
    else if (event.key === 'Home') onChange(0, 0)
    else return
    event.preventDefault()
  }

  return (
    <div
      ref={padRef}
      className="surround-pad"
      aria-label="Virtual surround position"
      onPointerDown={(event) => {
        if (event.button !== 0) return
        dragging.current = true
        event.currentTarget.setPointerCapture(event.pointerId)
        updateFromPointer(event)
      }}
      onPointerMove={(event) => {
        if (dragging.current) updateFromPointer(event)
      }}
      onPointerUp={() => {
        dragging.current = false
      }}
      onPointerCancel={() => {
        dragging.current = false
      }}
      onDoubleClick={() => onChange(0, 0)}
    >
      <span className="surround-axis surround-axis-horizontal" />
      <span className="surround-axis surround-axis-vertical" />
      <span className="surround-direction surround-front">Front</span>
      <span className="surround-direction surround-back">Back</span>
      <button
        type="button"
        className="surround-puck"
        role="slider"
        aria-label="Surround position"
        aria-valuemin={-1}
        aria-valuemax={1}
        aria-valuenow={Number(x.toFixed(2))}
        aria-valuetext={`Left/right ${Math.round(x * 100)}, front/back ${Math.round(y * 100)}`}
        style={{ left: `${(x + 1) * 50}%`, top: `${(y + 1) * 50}%` }}
        onKeyDown={handleKeyDown}
      />
    </div>
  )
}

function Waveform({ samples }: { samples: WaveSample[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return

    const width = canvas.clientWidth
    const height = canvas.clientHeight
    const ratio = window.devicePixelRatio || 1
    canvas.width = width * ratio
    canvas.height = height * ratio
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.clearRect(0, 0, width, height)
    context.strokeStyle = '#2456c9'
    context.lineWidth = 1.25
    context.beginPath()

    const visibleSamples = samples.slice(-150)
    visibleSamples.forEach((sample, index) => {
      const x = (index / Math.max(visibleSamples.length - 1, 1)) * width
      const top = ((1 - sample.max) / 2) * height
      const bottom = ((1 - sample.min) / 2) * height
      context.moveTo(x, top)
      context.lineTo(x, bottom)
    })
    context.stroke()
  }, [samples])

  return <canvas className="waveform" ref={canvasRef} aria-label="Live waveform" />
}

function LevelMeter({ level, label }: { level: number; label: string }) {
  const value = Math.min(1, Math.max(0, level))
  return (
    <div
      className="meter"
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
    >
      <span style={{ width: `${value * 100}%` }} />
    </div>
  )
}

function defaultSettings(): AppSettings {
  return { devices: [], masterVolume: 1 }
}

export function App() {
  const [outputs, setOutputs] = useState<AudioDevice[]>([])
  const [microphones, setMicrophones] = useState<AudioDevice[]>([])
  const [microphoneId, setMicrophoneId] = useState('')
  const [calibrationStatus, setCalibrationStatus] = useState('')
  const outputsRef = useRef<AudioDevice[]>([])
  const [settings, setSettings] = useState<AppSettings>(defaultSettings)
  const [settingsLoaded, setSettingsLoaded] = useState(false)
  const [status, setStatus] = useState<EngineStatus>(initialStatus)
  const [meters, setMeters] = useState<Record<string, DeviceMeter>>({})
  const [waveforms, setWaveforms] = useState<Record<string, WaveSample[]>>({})
  const [latencies, setLatencies] = useState<LatencyRecord[]>([])
  const [localError, setLocalError] = useState<string | null>(null)

  const preferenceById = useMemo(
    () => new Map(settings.devices.map((item) => [item.deviceId, item])),
    [settings.devices]
  )

  useEffect(() => {
    let active = true
    const remove = window.onetune.onEngineMessage((message) => {
      if (typeof message !== 'object' || message === null || !('type' in message)) {
        return
      }

      if (message.type === 'engine-ready') {
        send({ type: 'refresh-devices' })
      } else if (message.type === 'devices' && 'outputs' in message) {
        const available = message.outputs as AudioDevice[]
        const availableInputs = ('inputs' in message
          ? message.inputs
          : []) as AudioDevice[]
        const microphoneInputs = availableInputs.filter(
          (device) => !device.label.toLowerCase().includes('cable')
        )
        outputsRef.current = available
        setOutputs(available)
        setMicrophones(microphoneInputs)
        setMicrophoneId((current) =>
          microphoneInputs.some((device) => device.deviceId === current)
            ? current
            : microphoneInputs[0]?.deviceId ?? ''
        )
        setSettings((current) => ({
          ...current,
          devices: reconcileDeviceSettings(available, current.devices)
        }))
      } else if (message.type === 'status' && 'status' in message) {
        setStatus(message.status as EngineStatus)
      } else if (message.type === 'latency' && 'record' in message) {
        setLatencies((current) => [
          ...current.slice(-11),
          message.record as LatencyRecord
        ])
      } else if (message.type === 'meters' && 'meters' in message) {
        const records = message.meters as DeviceMeter[]
        setMeters(Object.fromEntries(records.map((record) => [record.deviceId, record])))
        setWaveforms((current) => {
          const next = { ...current }
          for (const record of records) {
            next[record.deviceId] = [
              ...(current[record.deviceId] ?? []).slice(-149),
              { min: record.min, max: record.max }
            ]
          }
          return next
        })
      } else if (message.type === 'error' && 'error' in message) {
        setLocalError(String(message.error))
      } else if (
        message.type === 'calibration-progress' &&
        'current' in message &&
        typeof message.current === 'number' &&
        'total' in message &&
        typeof message.total === 'number' &&
        'deviceName' in message &&
        typeof message.deviceName === 'string'
      ) {
        setCalibrationStatus(
          `Measuring ${message.deviceName} (${message.current} of ${message.total})…`
        )
      } else if (message.type === 'calibration-complete' && 'delays' in message) {
        const result = message.delays as Array<{
          deviceId: string
          delayMs: number
        }>
        setSettings((current) => ({
          ...current,
          devices: current.devices.map((device) => {
            const calibrated = result.find(
              (item) => item.deviceId === device.deviceId
            )
            return calibrated
              ? { ...device, delayMs: calibrated.delayMs }
              : device
          })
        }))
        setCalibrationStatus('Calibration complete. Review the measured delays.')
      }
    })
    window.onetune.sendEngineCommand({ type: 'refresh-devices' })

    void window.onetune
      .loadSettings()
      .then((loaded) => {
        if (!active) return
        setSettings({
          ...loaded,
          devices: reconcileDeviceSettings(outputsRef.current, loaded.devices)
        })
        setSettingsLoaded(true)
      })
      .catch((error: unknown) => {
        if (!active) return
        setLocalError(`Could not load settings: ${errorMessage(error)}`)
        setSettingsLoaded(true)
      })

    return () => {
      active = false
      remove()
    }
  }, [])

  useEffect(() => {
    if (!settingsLoaded) return
    send({ type: 'apply-settings', settings })
    const timer = window.setTimeout(() => {
      void window.onetune.saveSettings(settings).catch((error: unknown) => {
        setLocalError(`Could not save settings: ${errorMessage(error)}`)
      })
    }, 350)
    return () => window.clearTimeout(timer)
  }, [settings, settingsLoaded])

  function send(command: EngineCommand): void {
    window.onetune.sendEngineCommand(command)
  }

  function updateDevice(
    deviceId: string,
    updates: Partial<Omit<DeviceSettings, 'deviceId'>>
  ): void {
    setSettings((current) => ({
      ...current,
      devices: current.devices.map((device) =>
        device.deviceId === deviceId ? { ...device, ...updates } : device
      )
    }))
  }

  function toggleOutput(device: AudioDevice): void {
    setSettings((current) => {
      const preference = current.devices.find(
        (item) => item.deviceId === device.deviceId
      )
      if (preference) {
        return {
          ...current,
          devices: current.devices.map((item) =>
            item.deviceId === device.deviceId
              ? { ...item, selected: !item.selected, label: device.label }
              : item
          )
        }
      }

      return {
        ...current,
        devices: [
          ...current.devices,
          createDefaultDeviceSettings(device.deviceId, device.label, true)
        ]
      }
    })
  }

  function setDelay(deviceId: string, milliseconds: number): void {
    updateDevice(deviceId, { delayMs: milliseconds })
    send({ type: 'set-delay', deviceId, milliseconds })
  }

  function setDeviceVolume(deviceId: string, volume: number): void {
    updateDevice(deviceId, { volume })
    send({ type: 'set-volume', deviceId, volume })
  }

  function setDeviceMute(deviceId: string, muted: boolean): void {
    updateDevice(deviceId, { muted })
    send({ type: 'set-mute', deviceId, muted })
  }

  const availableOutputIds = new Set(outputs.map((device) => device.deviceId))
  const selectedIds = settings.devices
    .filter((device) => device.selected && availableOutputIds.has(device.deviceId))
    .map((device) => device.deviceId)
  const masterLevel = Object.values(meters).reduce(
    (level, meter) => Math.max(level, meter.masterLevel),
    0
  )
  const firstSelectedId = selectedIds[0]
  const masterWaveform = firstSelectedId
    ? waveforms[firstSelectedId] ?? []
    : []

  return (
    <main>
      <header className="app-header">
        <div>
          <p className="eyebrow">MULTI-OUTPUT AUDIO</p>
          <h1>OneTune</h1>
        </div>
        <div className="header-controls">
          <span className={`connection-state ${status.running ? 'is-running' : ''}`}>
            {status.busy ? 'Working' : status.running ? 'Sharing' : 'Stopped'}
          </span>
          <button
            className="primary-button"
            type="button"
            onClick={() =>
              status.running
                ? send({ type: 'stop' })
                : send({ type: 'start', outputIds: selectedIds })
            }
            disabled={status.busy || (!status.running && selectedIds.length === 0)}
          >
            {status.running ? 'Stop sharing' : 'Start sharing'}
          </button>
        </div>
      </header>

      <section className="source-strip" aria-label="Audio source status">
        <div>
          <span className="source-label">Capture source</span>
          <strong>{status.cableOutputFound ? 'CABLE Output detected' : 'CABLE Output not detected'}</strong>
        </div>
        <div>
          <span className="source-label">Windows default</span>
          <strong>
            {status.defaultOutputLooksCorrect
              ? 'CABLE Input is default'
              : status.cableInputFound
                ? 'CABLE Input found, but not default'
                : 'CABLE Input not detected'}
          </strong>
        </div>
        <button type="button" className="quiet-button" onClick={() => send({ type: 'refresh-devices' })}>
          Refresh devices
        </button>
      </section>

      <section className="calibration-strip">
        <div>
          <strong>Sync calibration</strong>
          <small>Select a microphone; OneTune will play a short chirp through each selected output.</small>
        </div>
        <select
          value={microphoneId}
          disabled={status.busy || microphones.length === 0}
          onChange={(event) => setMicrophoneId(event.target.value)}
          aria-label="Calibration microphone"
        >
          {microphones.length === 0 ? (
            <option value="">No microphone detected</option>
          ) : (
            microphones.map((microphone) => (
              <option key={microphone.deviceId} value={microphone.deviceId}>
                {microphone.label || 'Unnamed microphone'}
              </option>
            ))
          )}
        </select>
        <button
          type="button"
          className="quiet-button"
          disabled={
            !status.running ||
            status.busy ||
            selectedIds.length < 2 ||
            !microphoneId
          }
          onClick={() =>
            send({
              type: 'calibrate',
              deviceIds: selectedIds,
              microphoneId
            })
          }
        >
          Calibrate sync
        </button>
        {calibrationStatus && <small role="status">{calibrationStatus}</small>}
      </section>

      {(status.error || localError) && (
        <p className="error-message" role="alert">
          {status.error ?? localError}
        </p>
      )}

      <section className="mixer-section">
        <div className="section-heading">
          <div>
            <p className="eyebrow">OUTPUT ROUTING</p>
            <h2>Devices <span>{outputs.length}</span></h2>
          </div>
          <p className="section-note">Select one or more outputs. CABLE and Bluetooth Hands-Free endpoints are hidden.</p>
        </div>

        {outputs.length === 0 ? (
          <div className="empty-state">
            <strong>No playback outputs available</strong>
            <p>Connect an output device, then refresh the list.</p>
          </div>
        ) : (
          <div className="device-list">
            {outputs.map((device, index) => {
              const preference = preferenceById.get(device.deviceId)
              const selected = preference?.selected ?? false
              const meter = meters[device.deviceId]
              return (
                <article className={`device-lane ${selected ? 'is-selected' : ''}`} key={device.deviceId}>
                  <div className="lane-select">
                    <input
                      type="checkbox"
                      id={`device-${device.deviceId}`}
                      checked={selected}
                      onChange={() => toggleOutput(device)}
                      aria-label={`Select ${device.label}`}
                    />
                    <span className="device-index">{String(index + 1).padStart(2, '0')}</span>
                    <label className="device-title" htmlFor={`device-${device.deviceId}`}>
                      <strong>{device.label || 'Unnamed output'}</strong>
                      <small>{selected ? 'Selected output' : 'Not selected'}</small>
                    </label>
                  </div>

                  <div className="waveform-column">
                    <Waveform samples={waveforms[device.deviceId] ?? []} />
                    <LevelMeter level={meter?.level ?? 0} label={`${device.label} level`} />
                  </div>

                  <div className="lane-controls">
                    <label className="slider-control">
                      <span>Volume</span>
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.01"
                        value={preference?.volume ?? 1}
                        disabled={!selected}
                        onChange={(event) => setDeviceVolume(device.deviceId, Number(event.target.value))}
                      />
                      <output>{Math.round((preference?.volume ?? 1) * 100)}%</output>
                    </label>
                    <button
                      type="button"
                      className={`small-button ${preference?.muted ? 'is-active' : ''}`}
                      aria-pressed={preference?.muted ?? false}
                      disabled={!selected}
                      onClick={() => setDeviceMute(device.deviceId, !(preference?.muted ?? false))}
                    >
                      {preference?.muted ? 'Muted' : 'Mute'}
                    </button>
                    <button
                      type="button"
                      className="small-button"
                      disabled={!status.running || !selected}
                      onClick={() => send({ type: 'test-tone', deviceId: device.deviceId })}
                    >
                      Test
                    </button>
                    <label className="slider-control delay-control">
                      <span>Delay</span>
                      <input
                        type="range"
                        min="0"
                        max="1000"
                        step="1"
                        value={preference?.delayMs ?? 0}
                        disabled={!selected}
                        onChange={(event) => setDelay(device.deviceId, Number(event.target.value))}
                      />
                      <output>{preference?.delayMs ?? 0} ms</output>
                    </label>
                  </div>

                  {preference && (
                    <details className="sound-controls">
                      <summary>Sound controls</summary>
                      <div className="sound-control-grid">
                        <div className="tone-controls">
                          <label className="sound-slider">
                            <span>Bass</span>
                            <input
                              type="range"
                              min="-12"
                              max="12"
                              step="1"
                              value={preference.bassDb}
                              disabled={!selected}
                              onChange={(event) =>
                                updateDevice(device.deviceId, {
                                  bassDb: Number(event.target.value)
                                })
                              }
                            />
                            <output>{preference.bassDb} dB</output>
                          </label>
                          <label className="sound-slider">
                            <span>Treble</span>
                            <input
                              type="range"
                              min="-12"
                              max="12"
                              step="1"
                              value={preference.trebleDb}
                              disabled={!selected}
                              onChange={(event) =>
                                updateDevice(device.deviceId, {
                                  trebleDb: Number(event.target.value)
                                })
                              }
                            />
                            <output>{preference.trebleDb} dB</output>
                          </label>
                          <button
                            type="button"
                            className="small-button"
                            disabled={!selected}
                            onClick={() =>
                              updateDevice(device.deviceId, { bassDb: 0, trebleDb: 0 })
                            }
                          >
                            Reset tone
                          </button>
                        </div>

                        <div className="equalizer-controls">
                          <div className="sound-control-heading">
                            <label>
                              EQ preset
                              <select
                                value={preference.eqPreset}
                                disabled={!selected}
                                onChange={(event) => {
                                  if (!isEqPreset(event.target.value)) return
                                  if (event.target.value === 'custom') {
                                    updateDevice(device.deviceId, { eqPreset: 'custom' })
                                    return
                                  }
                                  updateDevice(device.deviceId, {
                                    eqPreset: event.target.value,
                                    eqBands: [...EQ_PRESETS[event.target.value]]
                                  })
                                }}
                              >
                                {EQ_PRESET_NAMES.map((preset) => (
                                  <option key={preset} value={preset}>
                                    {preset === 'bass-boost'
                                      ? 'Bass boost'
                                      : preset.charAt(0).toUpperCase() + preset.slice(1)}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="inline-toggle">
                              <input
                                type="checkbox"
                                checked={preference.eqEnabled}
                                disabled={!selected}
                                onChange={(event) =>
                                  updateDevice(device.deviceId, {
                                    eqEnabled: event.target.checked
                                  })
                                }
                              />
                              EQ enabled
                            </label>
                          </div>
                          <div className="eq-band-grid">
                            {EQ_BAND_FREQUENCIES.map((frequency, bandIndex) => (
                              <label className="eq-band" key={frequency}>
                                <span>{frequency >= 1000 ? `${frequency / 1000}k` : frequency}</span>
                                <input
                                  type="range"
                                  min="-12"
                                  max="12"
                                  step="1"
                                  value={preference.eqBands[bandIndex] ?? 0}
                                  disabled={!selected || !preference.eqEnabled}
                                  aria-label={`${frequency} Hz equalizer band`}
                                  onChange={(event) => {
                                    const eqBands = [...preference.eqBands]
                                    eqBands[bandIndex] = Number(event.target.value)
                                    updateDevice(device.deviceId, {
                                      eqPreset: 'custom',
                                      eqBands
                                    })
                                  }}
                                />
                                <output>{preference.eqBands[bandIndex] ?? 0}</output>
                              </label>
                            ))}
                          </div>
                        </div>

                        <label className="sound-select">
                          Sound mode
                          <select
                            value={preference.soundMode}
                            disabled={!selected}
                            onChange={(event) => {
                              const mode = SOUND_MODES.find(
                                (item) => item.value === event.target.value
                              )
                              if (mode) updateDevice(device.deviceId, { soundMode: mode.value })
                            }}
                          >
                            {SOUND_MODES.map((mode) => (
                              <option key={mode.value} value={mode.value}>
                                {mode.label}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="sound-slider balance-control">
                          <span>Balance</span>
                          <input
                            type="range"
                            min="-100"
                            max="100"
                            step="1"
                            value={Math.round(preference.balance * 100)}
                            disabled={!selected}
                            onChange={(event) =>
                              updateDevice(device.deviceId, {
                                balance: Number(event.target.value) / 100
                              })
                            }
                          />
                          <output>
                            {preference.balance < 0
                              ? `L ${Math.round(-preference.balance * 100)}`
                              : preference.balance > 0
                                ? `R ${Math.round(preference.balance * 100)}`
                                : 'Center'}
                          </output>
                        </label>

                        <div className="surround-control">
                          <div>
                            <strong>Surround pad</strong>
                            <small>Drag the puck; double-click or press Home to reset.</small>
                          </div>
                          <SurroundPad
                            x={preference.surroundX}
                            y={preference.surroundY}
                            onChange={(surroundX, surroundY) =>
                              updateDevice(device.deviceId, { surroundX, surroundY })
                            }
                          />
                        </div>

                        <label className="inline-toggle limiter-toggle">
                          <input
                            type="checkbox"
                            checked={preference.limiterEnabled}
                            disabled={!selected}
                            onChange={(event) =>
                              updateDevice(device.deviceId, {
                                limiterEnabled: event.target.checked
                              })
                            }
                          />
                          Limiter
                          <small>Reduces peaks from strong EQ boosts.</small>
                        </label>
                      </div>
                    </details>
                  )}
                </article>
              )
            })}
          </div>
        )}
      </section>

      <section className="master-lane">
        <div className="master-heading">
          <p className="eyebrow">MASTER</p>
          <strong>All selected outputs</strong>
        </div>
        <div className="master-waveform">
          <Waveform samples={masterWaveform} />
          <LevelMeter level={masterLevel} label="Master level" />
        </div>
        <label className="slider-control master-volume">
          <span>Master volume</span>
          <input
            type="range"
            min="0"
            max="1"
            step="0.01"
            value={settings.masterVolume}
            onChange={(event) => {
              const volume = Number(event.target.value)
              setSettings((current) => ({ ...current, masterVolume: volume }))
              send({ type: 'set-master-volume', volume })
            }}
          />
          <output>{Math.round(settings.masterVolume * 100)}%</output>
        </label>
      </section>

      <details className="diagnostics">
        <summary>Latency diagnostics</summary>
        {latencies.length === 0 ? (
          <p>Measurements are logged every five seconds while sharing.</p>
        ) : (
          latencies.map((record) => (
            <p className="latency-row" key={`${record.deviceId}-${record.timestamp}`}>
              {record.deviceId.slice(0, 12)} | base {record.baseLatencySeconds?.toFixed(4) ?? 'n/a'} s | output {record.outputLatencySeconds?.toFixed(4) ?? 'n/a'} s | clock {record.contextCurrentTimeSeconds.toFixed(4)} s
            </p>
          ))
        )}
      </details>
    </main>
  )
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}
