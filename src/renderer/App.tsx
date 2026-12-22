import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import lightAppIcon from '../../icons/icon-64.png'
import darkAppIcon from '../../icons/icon-dark.png'
import type { EngineCommand } from '../shared/ipc'
import type {
  AppSettings,
  AudioDevice,
  DeviceMeter,
  DeviceSettings,
  EqPreset,
  EngineStatus,
  LatencyRecord,
  SourceMeter,
  SoundMode
} from '../shared/types'
import {
  createDefaultDeviceSettings,
  reconcileDeviceSettings
} from '../engine/deviceSettings'
import { EQ_BAND_FREQUENCIES, EQ_PRESETS } from '../engine/soundControls'
import {
  applyMasterTone,
  createDefaultMasterTone,
  type MasterToneSettings
} from './masterTone'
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

type UiTheme = 'day' | 'night' | 'moderate'

function isUiTheme(value: string): value is UiTheme {
  return value === 'day' || value === 'night' || value === 'moderate'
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

function isSourceMeter(value: unknown): value is SourceMeter {
  if (typeof value !== 'object' || value === null) return false
  return (
    'min' in value &&
    typeof value.min === 'number' &&
    'max' in value &&
    typeof value.max === 'number' &&
    'level' in value &&
    typeof value.level === 'number'
  )
}

function Waveform({
  samples,
  color = '#2456c9'
}: {
  samples: WaveSample[]
  color?: string
}) {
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
    context.strokeStyle = color
    context.lineWidth = 1.6
    context.beginPath()

    const visibleSamples = samples.slice(-150)
    visibleSamples.forEach((sample, index) => {
      const x = (index / Math.max(visibleSamples.length - 1, 1)) * width
      const top = Math.max(0, Math.min(height, ((1 - sample.max * 2.5) / 2) * height))
      const bottom = Math.max(0, Math.min(height, ((1 - sample.min * 2.5) / 2) * height))
      context.moveTo(x, top)
      context.lineTo(x, bottom)
    })
    context.stroke()
  }, [color, samples])

  return <canvas className="waveform" ref={canvasRef} aria-label="Live waveform" />
}

function LevelMeter({
  level,
  label
}: {
  level: number
  label: string
}) {
  const value = Math.min(1, Math.max(0, level))
  const decibels = value > 0 ? 20 * Math.log10(value) : Number.NEGATIVE_INFINITY
  const meterWidth = Number.isFinite(decibels)
    ? Math.max(0, Math.min(100, ((decibels + 72) / 72) * 100))
    : 0
  const tone = decibels >= -6 ? 'peak' : decibels >= -18 ? 'hot' : 'safe'

  return (
    <div className="level-meter">
      <div
        className="meter-track"
        role="meter"
        aria-label={label}
        aria-valuemin={-72}
        aria-valuemax={0}
        aria-valuenow={Number.isFinite(decibels) ? Math.max(-72, decibels) : -72}
        aria-valuetext={Number.isFinite(decibels) ? `${decibels.toFixed(1)} dB` : 'No signal'}
      >
        <span className={`meter-fill ${tone}`} style={{ width: `${meterWidth}%` }} />
      </div>
      <output>{Number.isFinite(decibels) ? `${decibels.toFixed(1)} dB` : '−∞ dB'}</output>
    </div>
  )
}

function volumeToDecibels(volume: number): number {
  return volume > 0 ? Math.max(-60, 20 * Math.log10(volume)) : -60
}

function decibelsToVolume(decibels: number): number {
  return decibels <= -60 ? 0 : Math.pow(10, decibels / 20)
}

function VolumeFader({
  label,
  value,
  disabled = false,
  onChange
}: {
  label: string
  value: number
  disabled?: boolean
  onChange: (volume: number) => void
}) {
  const decibels = volumeToDecibels(value)
  const fillPercent = Math.max(0, Math.min(100, ((decibels + 60) / 60) * 100))
  const scaleLabels = [-60, -45, -30, -15, 0]

  return (
    <div className="volume-control">
      <div className="volume-heading">
        <span>{label}</span>
        <output>
          {value === 0 ? '−∞ dB' : `${decibels.toFixed(1)} dB`}
          <span className="volume-percent"> · {Math.round(value * 100)}%</span>
        </output>
      </div>
      <div className="fader-scale" aria-hidden="true">
        {scaleLabels.map((tick) => <span key={tick}>{tick === 0 ? '0 dB' : tick}</span>)}
      </div>
      <div className="fader-rail">
        <input
          className="db-fader"
          type="range"
          min="-60"
          max="0"
          step="0.5"
          value={Math.max(-60, Math.min(0, decibels))}
          style={{
            backgroundImage: `linear-gradient(to right, var(--channel-accent, var(--accent)) ${fillPercent}%, var(--fader-track) ${fillPercent}%)`
          }}
          disabled={disabled}
          aria-label={label}
          aria-valuetext={value === 0 ? 'Minus infinity decibels, 0 percent' : `${decibels.toFixed(1)} decibels, ${Math.round(value * 100)} percent`}
          onChange={(event) => onChange(decibelsToVolume(Number(event.target.value)))}
        />
        <span className="fader-tick-lines" aria-hidden="true">
          {scaleLabels.map((tick) => (
            <i key={tick} style={{ left: `${((tick + 60) / 60) * 100}%` }} />
          ))}
          <span className="fader-focus-marker" style={{ left: `${fillPercent}%` }} />
        </span>
      </div>
    </div>
  )
}

function Icon({
  name,
  size = 16
}: {
  name:
    | 'source'
    | 'speaker'
    | 'master'
    | 'refresh'
    | 'mute'
    | 'eq'
    | 'test'
    | 'remove'
    | 'bluetooth'
    | 'cast'
    | 'headphones'
    | 'display'
    | 'alignment'
  size?: number
}) {
  const paths = {
    source: <path d="M3 12h4l2.2-6 4.1 12 2.2-6H21" />,
    speaker: (
      <>
        <path d="M3 9v6h4l5 4V5L7 9H3Z" />
        <path d="M16 9a5 5 0 0 1 0 6M18.5 6.5a8.5 8.5 0 0 1 0 11" />
      </>
    ),
    master: (
      <>
        <path d="M5 19V9M10 19V5M15 19v-7M20 19V7" />
        <path d="M3 19h19" />
      </>
    ),
    refresh: (
      <>
        <path d="M20 7v5h-5M4 17v-5h5" />
        <path d="M6.1 9a7 7 0 0 1 11.6-2L20 12M4 12l2.3 5a7 7 0 0 0 11.6-2" />
      </>
    ),
    mute: (
      <>
        <path d="M3 9v6h4l5 4V5L7 9H3Z" />
        <path d="m16 9 5 6m0-6-5 6" />
      </>
    ),
    eq: <path d="M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-5 2v4" />,
    test: <path d="M4 12h3l2-6 4 12 2-6h5" />,
    remove: <path d="m6 6 12 12M18 6 6 18" />,
    bluetooth: <path d="M7 7 17 17l-5 4V3l5 4L7 17" />,
    cast: (
      <>
        <path d="M3 5h18v13h-7" />
        <path d="M3 21a2 2 0 0 1 2 2M3 17a6 6 0 0 1 6 6M3 13a10 10 0 0 1 10 10" />
      </>
    ),
    headphones: (
      <>
        <path d="M3 13v-1a9 9 0 0 1 18 0v1" />
        <path d="M3 13h4v8H5a2 2 0 0 1-2-2v-6Zm18 0h-4v8h2a2 2 0 0 0 2-2v-6Z" />
      </>
    ),
    display: (
      <>
        <rect x="3" y="4" width="18" height="13" rx="1" />
        <path d="M8 21h8m-4-4v4" />
      </>
    ),
    alignment: <path d="M4 5h16M4 10h10M4 15h16M4 20h10m3-12v4m-3 6v4" />
  }

  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
    </svg>
  )
}

function getDeviceIconName(label: string): 'speaker' | 'bluetooth' | 'cast' | 'headphones' | 'display' {
  const normalizedLabel = label.toLowerCase()
  if (normalizedLabel.includes('bluetooth')) return 'bluetooth'
  if (normalizedLabel.includes('cast') || normalizedLabel.includes('stream')) return 'cast'
  if (normalizedLabel.includes('headphone') || normalizedLabel.includes('headset')) {
    return 'headphones'
  }
  if (
    normalizedLabel.includes('hdmi') ||
    normalizedLabel.includes('display') ||
    normalizedLabel.includes('monitor')
  ) {
    return 'display'
  }
  return 'speaker'
}

function RotaryKnob({
  label,
  value,
  min,
  max,
  disabled,
  onChange
}: {
  label: string
  value: number
  min: number
  max: number
  disabled: boolean
  onChange: (value: number) => void
}) {
  const drag = useRef<{ pointerId: number; lastY: number; value: number } | null>(null)
  const knobRef = useRef<HTMLButtonElement>(null)
  const rotation = -135 + ((value - min) / (max - min)) * 270

  useEffect(() => {
    const knob = knobRef.current
    if (!knob) return

    function handleWheel(event: WheelEvent): void {
      event.preventDefault()
      const direction = event.deltaY < 0 ? 1 : event.deltaY > 0 ? -1 : 0
      if (direction === 0) return
      const step = event.shiftKey ? 3 : 1
      onChange(Math.min(max, Math.max(min, value + direction * step)))
    }

    knob.addEventListener('wheel', handleWheel, { passive: false })
    return () => knob.removeEventListener('wheel', handleWheel)
  }, [max, min, onChange, value])

  function handleKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>): void {
    const step = event.shiftKey ? 3 : 1
    if (event.key === 'ArrowUp' || event.key === 'ArrowRight') {
      onChange(Math.min(max, value + step))
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') {
      onChange(Math.max(min, value - step))
    } else if (event.key === 'Home') {
      onChange(0)
    } else {
      return
    }
    event.preventDefault()
  }

  return (
    <div className={`rotary-control ${disabled ? 'is-disabled' : ''}`}>
      <span>{label}</span>
      <button
        ref={knobRef}
        type="button"
        className="rotary-knob"
        role="slider"
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={`${value} decibels`}
        disabled={disabled}
        onPointerDown={(event) => {
          drag.current = {
            pointerId: event.pointerId,
            lastY: event.clientY,
            value
          }
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => {
          const current = drag.current
          if (!current || current.pointerId !== event.pointerId) return
          const next = Math.min(
            max,
            Math.max(min, current.value + (current.lastY - event.clientY) / 3)
          )
          current.lastY = event.clientY
          current.value = next
          onChange(Math.round(next))
        }}
        onPointerUp={() => {
          drag.current = null
        }}
        onPointerCancel={() => {
          drag.current = null
        }}
        onKeyDown={handleKeyDown}
        onDoubleClick={() => onChange(0)}
        title="Use arrow keys or the scroll wheel to adjust; double-click to reset"
      >
        <span className="rotary-marker" style={{ transform: `rotate(${rotation}deg)` }} />
      </button>
      <output>{value > 0 ? '+' : ''}{value} dB</output>
    </div>
  )
}

const DEVICE_WAVE_COLORS: Record<UiTheme, readonly string[]> = {
  day: ['#176d58', '#91620d', '#595bc0', '#b74c43'],
  night: ['#61c9ae', '#e7b45e', '#9696d9', '#df7970'],
  moderate: ['#72cdb5', '#edc16c', '#aaa8ec', '#ee9186']
}

const SOURCE_WAVE_COLORS: Record<UiTheme, string> = {
  day: '#176d58',
  night: '#61c9ae',
  moderate: '#72cdb5'
}

const MASTER_WAVE_COLORS: Record<UiTheme, string> = {
  day: '#91620d',
  night: '#e7b45e',
  moderate: '#edc16c'
}

function DeviceStrip({
  device,
  index,
  theme,
  preference,
  meter,
  samples,
  running,
  onToggle,
  onRemove,
  onVolume,
  onMute,
  onTest,
  onUpdate
}: {
  device: AudioDevice
  index: number
  theme: UiTheme
  preference: DeviceSettings
  meter: DeviceMeter | undefined
  samples: WaveSample[]
  running: boolean
  onToggle: () => void
  onRemove: () => void
  onVolume: (volume: number) => void
  onMute: () => void
  onTest: () => void
  onUpdate: (updates: Partial<Omit<DeviceSettings, 'deviceId'>>) => void
}) {
  const accent = DEVICE_WAVE_COLORS[theme][index % DEVICE_WAVE_COLORS[theme].length]!

  return (
    <article
      className={`console-channel device-channel accent-${index % 4} ${preference.selected ? 'is-selected' : ''}`}
      aria-label={device.label}
    >
      <header className="channel-heading">
        <div className="channel-title-row">
          <div className="channel-name">
            <Icon name={getDeviceIconName(device.label)} />
            <strong title={device.label}>{device.label || 'Unnamed output'}</strong>
          </div>
          <button
            type="button"
            className="strip-remove-button"
            aria-label={`Remove ${device.label} from mixer`}
            title={`Remove ${device.label} from mixer`}
            onClick={onRemove}
          >
            <Icon name="remove" size={14} />
          </button>
        </div>
        <div className="channel-heading-actions">
          <button
            type="button"
            className="route-switch"
            role="switch"
            aria-checked={preference.selected}
            aria-label={`Route to ${device.label}`}
            onClick={onToggle}
          >
            <span className="switch-track"><span /></span>
            <span>{preference.selected ? 'On' : 'Off'}</span>
          </button>
          <button
            type="button"
            className={`action-button mute-button ${preference.muted ? 'is-muted' : ''}`}
            aria-label={preference.muted ? `Unmute ${device.label}` : `Mute ${device.label}`}
            aria-pressed={preference.muted}
            disabled={!preference.selected}
            onClick={onMute}
          >
            <Icon name={preference.muted ? 'mute' : 'speaker'} />
            {preference.muted ? 'Unmute' : 'Mute'}
          </button>
        </div>
      </header>

      <Waveform samples={samples} color={accent} />
      <LevelMeter level={meter?.level ?? 0} label={`${device.label} output level`} />

      <div className="knob-row">
        <RotaryKnob
          label="Bass"
          value={preference.bassDb}
          min={-12}
          max={12}
          disabled={!preference.selected}
          onChange={(bassDb) => onUpdate({ bassDb })}
        />
        <RotaryKnob
          label="Treble"
          value={preference.trebleDb}
          min={-12}
          max={12}
          disabled={!preference.selected}
          onChange={(trebleDb) => onUpdate({ trebleDb })}
        />
      </div>

      <VolumeFader
        label="Volume"
        value={preference.volume}
        disabled={!preference.selected}
        onChange={onVolume}
      />

      <label className="strip-select">
        Sound mode
        <select
          value={preference.soundMode}
          disabled={!preference.selected}
          onChange={(event) => {
            const mode = SOUND_MODES.find((item) => item.value === event.target.value)
            if (mode) onUpdate({ soundMode: mode.value })
          }}
        >
          {SOUND_MODES.map((mode) => (
            <option key={mode.value} value={mode.value}>{mode.label}</option>
          ))}
        </select>
      </label>

      <section className="console-eq" aria-label={`${device.label} equalizer`}>
        <div className="eq-heading">
          <Icon name="eq" size={16} />
          <h3>Equalizer</h3>
        </div>
        <div className="console-eq-content">
          <label className="eq-preset">
            Preset
            <select
              value={preference.eqPreset}
              disabled={!preference.selected}
              onChange={(event) => {
                if (!isEqPreset(event.target.value)) return
                if (event.target.value === 'custom') {
                  onUpdate({ eqPreset: 'custom' })
                  return
                }
                onUpdate({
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
          <label className="eq-bypass">
            <input
              type="checkbox"
              checked={preference.eqEnabled}
              disabled={!preference.selected}
              onChange={(event) => onUpdate({ eqEnabled: event.target.checked })}
            />
            <span>Equalizer enabled</span>
            <output>{preference.eqEnabled ? 'On' : 'Off'}</output>
          </label>
          <label className="strip-balance">
            <span>Balance</span>
            <input
              type="range"
              min="-100"
              max="100"
              step="1"
              value={Math.round(preference.balance * 100)}
              disabled={!preference.selected}
              aria-label={`${device.label} balance`}
              onChange={(event) =>
                onUpdate({ balance: Number(event.target.value) / 100 })
              }
            />
            <output>
              {preference.balance === 0
                ? 'Center'
                : `${preference.balance < 0 ? 'L' : 'R'} ${Math.abs(Math.round(preference.balance * 100))}%`}
            </output>
          </label>
          <div className="eq-band-grid">
            {EQ_BAND_FREQUENCIES.map((frequency, bandIndex) => {
              const bandValue = preference.eqBands[bandIndex] ?? 0
              return (
                <label className="eq-band" key={frequency}>
                  <span>{frequency >= 1000 ? `${frequency / 1000} kHz` : `${frequency} Hz`}</span>
                  <output>{bandValue > 0 ? `+${bandValue}` : bandValue}</output>
                  <input
                    type="range"
                    min="-12"
                    max="12"
                    step="1"
                    value={bandValue}
                    disabled={!preference.selected || !preference.eqEnabled}
                    aria-label={`${frequency} Hz equalizer band in decibels`}
                    onChange={(event) => {
                      const eqBands = [...preference.eqBands]
                      eqBands[bandIndex] = Number(event.target.value)
                      onUpdate({ eqPreset: 'custom', eqBands })
                    }}
                  />
                </label>
              )
            })}
          </div>
        </div>
      </section>

      <div className="channel-actions">
        <button
          type="button"
          className="action-button test-button"
          disabled={!running || !preference.selected}
          onClick={onTest}
        >
          <Icon name="test" size={14} /> Test tone
        </button>
        <label className="limiter-switch">
          <input
            type="checkbox"
            checked={preference.limiterEnabled}
            disabled={!preference.selected}
            onChange={(event) => onUpdate({ limiterEnabled: event.target.checked })}
          />
          <span>Limiter</span>
          <output>{preference.limiterEnabled ? 'On' : 'Off'}</output>
        </label>
      </div>
    </article>
  )
}

function defaultSettings(): AppSettings {
  return { devices: [], masterVolume: 1 }
}

export function App() {
  const [outputs, setOutputs] = useState<AudioDevice[]>([])
  const [hiddenOutputIds, setHiddenOutputIds] = useState<string[]>([])
  const [theme, setTheme] = useState<UiTheme>('night')
  const [masterTone, setMasterTone] = useState<MasterToneSettings>(createDefaultMasterTone)
  const [alignmentOpen, setAlignmentOpen] = useState(false)
  const alignmentDialogRef = useRef<HTMLDialogElement>(null)
  const [microphones, setMicrophones] = useState<AudioDevice[]>([])
  const [microphoneId, setMicrophoneId] = useState('')
  const [calibrationStatus, setCalibrationStatus] = useState('')
  const outputsRef = useRef<AudioDevice[]>([])
  const [settings, setSettings] = useState<AppSettings>(defaultSettings)
  const [settingsLoaded, setSettingsLoaded] = useState(false)
  const [status, setStatus] = useState<EngineStatus>(initialStatus)
  const [meters, setMeters] = useState<Record<string, DeviceMeter>>({})
  const [waveforms, setWaveforms] = useState<Record<string, WaveSample[]>>({})
  const [sourceMeter, setSourceMeter] = useState<SourceMeter>({ min: 0, max: 0, level: 0 })
  const [sourceWaveform, setSourceWaveform] = useState<WaveSample[]>([])
  const [latencies, setLatencies] = useState<LatencyRecord[]>([])
  const [localError, setLocalError] = useState<string | null>(null)

  const preferenceById = useMemo(
    () => new Map(settings.devices.map((item) => [item.deviceId, item])),
    [settings.devices]
  )
  const effectiveSettings = useMemo(
    () => applyMasterTone(settings, masterTone),
    [masterTone, settings]
  )

  useEffect(() => {
    const dialog = alignmentDialogRef.current
    if (!dialog) return
    if (alignmentOpen && !dialog.open) dialog.showModal()
    else if (!alignmentOpen && dialog.open) dialog.close()
  }, [alignmentOpen])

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
        const source = 'sourceMeter' in message ? message.sourceMeter : null
        if (isSourceMeter(source)) {
          setSourceMeter(source)
          setSourceWaveform((current) => [
            ...current.slice(-149),
            { min: source.min, max: source.max }
          ])
        }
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
    send({ type: 'apply-settings', settings: effectiveSettings })
  }, [effectiveSettings, settingsLoaded])

  useEffect(() => {
    if (!settingsLoaded) return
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

  function removeOutput(deviceId: string): void {
    setHiddenOutputIds((current) =>
      current.includes(deviceId) ? current : [...current, deviceId]
    )
    setSettings((current) => ({
      ...current,
      devices: current.devices.map((device) =>
        device.deviceId === deviceId ? { ...device, selected: false } : device
      )
    }))
  }

  function restoreOutput(deviceId: string): void {
    setHiddenOutputIds((current) => current.filter((id) => id !== deviceId))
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
  const visibleOutputs = outputs.filter(
    (device) => !hiddenOutputIds.includes(device.deviceId)
  )
  const hiddenOutputs = outputs.filter(
    (device) => hiddenOutputIds.includes(device.deviceId)
  )
  const masterLevel = Object.values(meters).reduce(
    (level, meter) => Math.max(level, meter.masterLevel),
    0
  )
  const firstSelectedId = selectedIds[0]
  const masterWaveform = firstSelectedId
    ? waveforms[firstSelectedId] ?? []
    : []
  const consoleColumns = Math.max(visibleOutputs.length, 1)
  const consoleStyle: CSSProperties = {
    gridTemplateColumns: `repeat(${consoleColumns}, minmax(142px, 1fr)) minmax(190px, 1.25fr)`,
    minWidth: visibleOutputs.length > 4
      ? `${190 + visibleOutputs.length * 142 + visibleOutputs.length * 12}px`
      : undefined
  }

  return (
    <main data-theme={theme}>
      <header className="console-header">
        <div className="brand-lockup">
          <img
            className="brand-mark"
            src={theme === 'day' ? lightAppIcon : darkAppIcon}
            alt=""
          />
          <div>
            <p className="eyebrow">Audio routing</p>
            <h1>OneTune</h1>
          </div>
        </div>

        <div className="header-source" aria-label="Audio source status">
          <div className="source-monitor-copy">
            <div className="source-monitor-title">
              <Icon name="source" size={15} />
              <strong>Source</strong>
              <button
                type="button"
                className="icon-button refresh-button"
                aria-label="Refresh audio devices"
                title="Refresh audio devices"
                onClick={() => send({ type: 'refresh-devices' })}
              >
                <Icon name="refresh" size={14} />
              </button>
            </div>
            <span
              className={`source-chip ${status.cableOutputFound ? 'is-ready' : 'is-warning'}`}
              title={status.cableOutputFound ? 'CABLE Output detected' : 'CABLE Output not detected'}
            >
              <span className="status-dot" />
              CABLE Output
            </span>
            <span
              className={`source-default ${status.defaultOutputLooksCorrect ? 'is-ready' : 'is-warning'}`}
              title={
                status.defaultOutputLooksCorrect
                  ? 'CABLE Input is the Windows default'
                  : status.cableInputFound
                    ? 'CABLE Input found, but is not the Windows default'
                    : 'CABLE Input not detected'
              }
            >
              {status.defaultOutputLooksCorrect
                ? 'Windows default: CABLE Input'
                : status.cableInputFound
                  ? 'Set CABLE Input as default'
                  : 'Check Windows default'}
            </span>
          </div>
          <div className="source-monitor-signal">
            <Waveform samples={sourceWaveform} color={SOURCE_WAVE_COLORS[theme]} />
            <LevelMeter level={sourceMeter.level} label="Capture source level" />
          </div>
        </div>

        <VolumeFader
          label="Master volume"
          value={settings.masterVolume}
          onChange={(volume) => {
            setSettings((current) => ({ ...current, masterVolume: volume }))
            send({ type: 'set-master-volume', volume })
          }}
        />

        <label className="theme-control">
          <span>Theme</span>
          <select
            value={theme}
            aria-label="Color theme"
            onChange={(event) => {
              const nextTheme = event.target.value
              if (isUiTheme(nextTheme)) setTheme(nextTheme)
            }}
          >
            <option value="day">Day</option>
            <option value="night">Night</option>
            <option value="moderate">Moderate</option>
          </select>
        </label>

        <div className="header-actions">
          <span className={`connection-state ${status.running ? 'is-running' : ''}`}>
            <span className="status-dot" />
            {status.busy ? 'Working' : status.running ? 'Engine running' : 'Engine stopped'}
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
            {status.running ? 'Stop engine' : 'Start engine'}
          </button>
        </div>
      </header>

      <section className="console-toolbar">
        <div className="output-summary">
          <span className="eyebrow">Outputs</span>
          <strong>{selectedIds.length} selected</strong>
          <small>{outputs.length} available{hiddenOutputs.length ? ` · ${hiddenOutputs.length} removed` : ''}</small>
        </div>
        <label className="restore-output">
          <span>Add output</span>
          <select
            value=""
            disabled={hiddenOutputs.length === 0}
            aria-label="Restore a removed output"
            onChange={(event) => {
              if (event.target.value) restoreOutput(event.target.value)
            }}
          >
            <option value="">
              {hiddenOutputs.length ? 'Choose a device' : 'No removed devices'}
            </option>
            {hiddenOutputs.map((device) => (
              <option key={device.deviceId} value={device.deviceId}>
                {device.label || 'Unnamed output'}
              </option>
            ))}
          </select>
        </label>
        <div className="calibration-controls">
          <span className="calibration-label">Sync</span>
          <select
            value={microphoneId}
            disabled={status.busy || microphones.length === 0}
            onChange={(event) => setMicrophoneId(event.target.value)}
            aria-label="Calibration microphone"
          >
            {microphones.length === 0 ? (
              <option value="">No microphone</option>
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
            className="calibrate-button"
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
            Calibrate
          </button>
          {calibrationStatus && <small role="status">{calibrationStatus}</small>}
        </div>
        <button
          type="button"
          className="alignment-button"
          onClick={() => setAlignmentOpen(true)}
        >
          <Icon name="alignment" />
          Output alignment
        </button>
      </section>

      {(status.error || localError) && (
        <p className="error-message" role="alert">
          {status.error ?? localError}
        </p>
      )}

      <div className="console-scroll">
        <section className="console-grid" style={consoleStyle} aria-label="Audio mixer">
          {visibleOutputs.length === 0 ? (
            <div className="empty-channel">
              <strong>{outputs.length === 0 ? 'No outputs detected' : 'No output strips'}</strong>
              <span>
                {outputs.length === 0
                  ? 'Connect a device, then refresh.'
                  : 'Add a removed device from the output list above.'}
              </span>
            </div>
          ) : (
            visibleOutputs.map((device, index) => {
              const preference =
                preferenceById.get(device.deviceId) ??
                createDefaultDeviceSettings(device.deviceId, device.label)
              return (
                <DeviceStrip
                  key={device.deviceId}
                  device={device}
                  index={index}
                  theme={theme}
                  preference={preference}
                  meter={meters[device.deviceId]}
                  samples={waveforms[device.deviceId] ?? []}
                  running={status.running}
                  onToggle={() => toggleOutput(device)}
                  onRemove={() => removeOutput(device.deviceId)}
                  onVolume={(volume) => setDeviceVolume(device.deviceId, volume)}
                  onMute={() =>
                    setDeviceMute(device.deviceId, !preference.muted)
                  }
                  onTest={() =>
                    send({ type: 'test-tone', deviceId: device.deviceId })
                  }
                  onUpdate={(updates) => updateDevice(device.deviceId, updates)}
                />
              )
            })
          )}

          <aside className="console-channel master-channel">
            <header className="channel-heading">
              <div className="channel-name">
                <Icon name="master" />
                <strong>Master</strong>
              </div>
              <span className={`channel-indicator ${status.running ? 'is-live' : ''}`} />
            </header>
            <Waveform samples={masterWaveform} color={MASTER_WAVE_COLORS[theme]} />
            <LevelMeter
              level={masterLevel}
              label="Master output level"
            />
            <span className="source-device-name">All outputs</span>
            <small className="channel-hint">
              {selectedIds.length} routed
            </small>
            <p className="master-tone-hint">
              Adds to each output's tone settings.
            </p>
            <div className="knob-row master-knobs">
              <RotaryKnob
                label="Master bass"
                value={masterTone.bassDb}
                min={-12}
                max={12}
                disabled={false}
                onChange={(bassDb) =>
                  setMasterTone((current) => ({ ...current, bassDb }))
                }
              />
              <RotaryKnob
                label="Master treble"
                value={masterTone.trebleDb}
                min={-12}
                max={12}
                disabled={false}
                onChange={(trebleDb) =>
                  setMasterTone((current) => ({ ...current, trebleDb }))
                }
              />
            </div>
            <section className="console-eq master-eq" aria-label="Master equalizer">
              <div className="eq-heading">
                <Icon name="eq" size={16} />
                <h3>Equalizer</h3>
              </div>
              <div className="console-eq-content">
                <label className="eq-bypass">
                  <input
                    type="checkbox"
                    checked={masterTone.eqEnabled}
                    onChange={(event) =>
                      setMasterTone((current) => ({
                        ...current,
                        eqEnabled: event.target.checked
                      }))
                    }
                  />
                  <span>Master EQ</span>
                  <output>{masterTone.eqEnabled ? 'On' : 'Off'}</output>
                </label>
                <label className="eq-preset">
                  Preset
                  <select
                    value={masterTone.eqPreset}
                    onChange={(event) => {
                      const preset = event.target.value
                      if (!isEqPreset(preset)) return
                      if (preset === 'custom') {
                        setMasterTone((current) => ({
                          ...current,
                          eqEnabled: true,
                          eqPreset: preset
                        }))
                        return
                      }
                      setMasterTone((current) => ({
                        ...current,
                        eqEnabled: true,
                        eqPreset: preset,
                        eqBands: [...EQ_PRESETS[preset]]
                      }))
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
                <div className="eq-band-grid">
                  {EQ_BAND_FREQUENCIES.map((frequency, bandIndex) => {
                    const bandValue = masterTone.eqBands[bandIndex] ?? 0
                    return (
                      <label className="eq-band" key={frequency}>
                        <span>{frequency >= 1000 ? `${frequency / 1000} kHz` : `${frequency} Hz`}</span>
                        <output>{bandValue > 0 ? `+${bandValue}` : bandValue}</output>
                        <input
                          type="range"
                          min="-12"
                          max="12"
                          step="1"
                          value={bandValue}
                          disabled={!masterTone.eqEnabled}
                          aria-label={`Master ${frequency} Hz equalizer band`}
                          onChange={(event) => {
                            const eqBands = [...masterTone.eqBands]
                            eqBands[bandIndex] = Number(event.target.value)
                            setMasterTone((current) => ({
                              ...current,
                              eqPreset: 'custom',
                              eqBands
                            }))
                          }}
                        />
                      </label>
                    )
                  })}
                </div>
              </div>
            </section>
          </aside>
        </section>
      </div>

      <dialog
        ref={alignmentDialogRef}
        className="alignment-dialog"
        aria-labelledby="alignment-title"
        onCancel={(event) => {
          event.preventDefault()
          setAlignmentOpen(false)
        }}
        onClose={() => setAlignmentOpen(false)}
      >
        <header className="alignment-dialog-header">
          <div>
            <p className="eyebrow">Output alignment</p>
            <h2 id="alignment-title">Delay timeline</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="Close output alignment"
            onClick={() => setAlignmentOpen(false)}
          >
            <Icon name="remove" />
          </button>
        </header>
        <p className="alignment-guidance">Adjust faster outputs to match the slowest device.</p>
        <div className="timeline-ruler" aria-hidden="true">
          <span>0 ms</span><span>250</span><span>500</span><span>750</span><span>1000 ms</span>
        </div>
        {selectedIds.length === 0 ? (
          <p className="timeline-empty">Select an output to set its delay.</p>
        ) : (
          selectedIds.map((deviceId) => {
            const device = outputs.find((item) => item.deviceId === deviceId)
            const preference = preferenceById.get(deviceId)
            if (!device || !preference) return null
            const outputIndex = outputs.indexOf(device)
            return (
              <label className={`timeline-row accent-${outputIndex % 4}`} key={deviceId}>
                <span title={device.label}>{device.label}</span>
                <input
                  type="range"
                  min="0"
                  max="1000"
                  step="1"
                  value={preference.delayMs}
                  aria-label={`${device.label} delay`}
                  onChange={(event) => setDelay(deviceId, Number(event.target.value))}
                />
                <output>{preference.delayMs} ms</output>
              </label>
            )
          })
        )}
      </dialog>

      <details className="diagnostics">
        <summary>Latency diagnostics</summary>
        {latencies.length === 0 ? (
          <p>Measurements are logged every five seconds while the engine is running.</p>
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
