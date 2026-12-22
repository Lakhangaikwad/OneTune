import { useEffect, useRef } from 'react'
import {
  MIXER_BUS_IDS,
  type AudioDevice,
  type MixerBusId,
  type MixerInputMeter,
  type MixerInputSettings,
  type MixerSettings,
  type RecordingState
} from '../shared/types'
import {
  busLabel,
  createExtraInput,
  formatRecordingDuration,
  isMixerBusId,
  resolveOutputBus
} from '../engine/mixer'

interface MixerDialogProps {
  open: boolean
  onClose: () => void
  running: boolean
  mixer: MixerSettings
  onChangeMixer: (updater: (current: MixerSettings) => MixerSettings) => void
  outputs: AudioDevice[]
  microphones: AudioDevice[]
  mixerMeters: Record<string, MixerInputMeter>
  recordingState: RecordingState
  recordingNotice: string
  onStartRecording: (busId: MixerBusId) => void
  onStopRecording: () => void
}

function MeterBar({ level, label }: { level: number; label: string }) {
  const value = Math.min(1, Math.max(0, level))
  const decibels = value > 0 ? 20 * Math.log10(value) : Number.NEGATIVE_INFINITY
  const width = Number.isFinite(decibels)
    ? Math.max(0, Math.min(100, ((decibels + 72) / 72) * 100))
    : 0
  const tone = decibels >= -6 ? 'peak' : decibels >= -18 ? 'hot' : 'safe'

  return (
    <div className="level-meter mixer-meter">
      <div
        className="meter-track"
        role="meter"
        aria-label={label}
        aria-valuemin={-72}
        aria-valuemax={0}
        aria-valuenow={Number.isFinite(decibels) ? Math.max(-72, decibels) : -72}
      >
        <span className={`meter-fill ${tone}`} style={{ width: `${width}%` }} />
      </div>
      <output>{Number.isFinite(decibels) ? `${decibels.toFixed(1)} dB` : '−∞ dB'}</output>
    </div>
  )
}

export function MixerDialog({
  open,
  onClose,
  running,
  mixer,
  onChangeMixer,
  outputs,
  microphones,
  mixerMeters,
  recordingState,
  recordingNotice,
  onStartRecording,
  onStopRecording
}: MixerDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    else if (!open && dialog.open) dialog.close()
  }, [open])

  const addedDeviceIds = new Set(
    mixer.inputs.filter((item) => !item.isPrimary).map((item) => item.deviceId)
  )
  const availableExtraInputs = microphones.filter(
    (device) => !addedDeviceIds.has(device.deviceId)
  )

  function updateInput(
    inputId: string,
    updater: (input: MixerInputSettings) => MixerInputSettings
  ): void {
    onChangeMixer((current) => ({
      ...current,
      inputs: current.inputs.map((item) => (item.id === inputId ? updater(item) : item))
    }))
  }

  function removeInput(inputId: string): void {
    onChangeMixer((current) => ({
      ...current,
      inputs: current.inputs.filter((item) => item.id !== inputId || item.isPrimary)
    }))
  }

  function addInput(deviceId: string): void {
    const device = microphones.find((item) => item.deviceId === deviceId)
    if (!device) return
    onChangeMixer((current) => ({
      ...current,
      inputs: [...current.inputs, createExtraInput(device.deviceId, device.label)]
    }))
  }

  return (
    <dialog
      ref={dialogRef}
      className="alignment-dialog mixer-dialog"
      aria-labelledby="mixer-title"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClose={onClose}
    >
      <header className="alignment-dialog-header">
        <div>
          <p className="eyebrow">Mixer</p>
          <h2 id="mixer-title">Inputs, buses, dynamics, and recorder</h2>
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label="Close mixer"
          onClick={onClose}
        >
          <svg
            aria-hidden="true"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m6 6 12 12M18 6 6 18" />
          </svg>
        </button>
      </header>

      <section className="settings-section">
        <div className="mixer-section-header">
          <h3>Input strips and routing matrix</h3>
          <label className="mixer-add-input">
            <span>Add input</span>
            <select
              value=""
              disabled={availableExtraInputs.length === 0}
              aria-label="Add audio input strip"
              onChange={(event) => {
                if (event.target.value) addInput(event.target.value)
              }}
            >
              <option value="">
                {availableExtraInputs.length > 0 ? 'Choose microphone' : 'No more inputs'}
              </option>
              {availableExtraInputs.map((device) => (
                <option key={device.deviceId} value={device.deviceId}>
                  {device.label || 'Unnamed microphone'}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="mixer-inputs-list">
          {mixer.inputs.map((input) => {
            const meter = mixerMeters[input.id]
            return (
              <div className="mixer-input-row" key={input.id}>
                <div className="mixer-input-top">
                  <div className="mixer-input-title">
                    <strong>{input.label}</strong>
                    <span className="mixer-badge">
                      {input.isPrimary ? 'Primary' : 'Extra'}
                    </span>
                  </div>
                  <div className="mixer-input-actions">
                    <button
                      type="button"
                      className={`action-button mute-button ${input.muted ? 'is-muted' : ''}`}
                      aria-pressed={input.muted}
                      onClick={() =>
                        updateInput(input.id, (item) => ({ ...item, muted: !item.muted }))
                      }
                    >
                      {input.muted ? 'Unmute' : 'Mute'}
                    </button>
                    {!input.isPrimary && (
                      <button
                        type="button"
                        className="action-button"
                        onClick={() => removeInput(input.id)}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>

                <div className="mixer-input-main">
                  <label className="mixer-slider-field">
                    <span>Level</span>
                    <input
                      type="range"
                      min="0"
                      max="100"
                      step="1"
                      value={Math.round(input.volume * 100)}
                      aria-label={`${input.label} volume`}
                      onChange={(event) => {
                        const volume = Number(event.target.value) / 100
                        updateInput(input.id, (item) => ({ ...item, volume }))
                      }}
                    />
                    <output>{Math.round(input.volume * 100)}%</output>
                  </label>

                  <MeterBar level={meter?.level ?? 0} label={`${input.label} input level`} />

                  <div className="mixer-bus-routes" role="group" aria-label={`Route ${input.label} to buses`}>
                    <span>Buses</span>
                    {MIXER_BUS_IDS.map((busId) => {
                      const active = input.routes[busId]
                      return (
                        <button
                          key={busId}
                          type="button"
                          className={`mixer-bus-toggle ${active ? 'is-active' : ''}`}
                          aria-pressed={active}
                          onClick={() =>
                            updateInput(input.id, (item) => ({
                              ...item,
                              routes: { ...item.routes, [busId]: !item.routes[busId] }
                            }))
                          }
                        >
                          {busLabel(busId)}
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div className="mixer-dynamics-row">
                  <div className="mixer-fx-group">
                    <label className="settings-checkbox">
                      <input
                        type="checkbox"
                        checked={input.gate.enabled}
                        onChange={(event) =>
                          updateInput(input.id, (item) => ({
                            ...item,
                            gate: { ...item.gate, enabled: event.target.checked }
                          }))
                        }
                      />
                      <span>Noise gate</span>
                    </label>
                    <label className="mixer-mini-slider">
                      <span>Threshold</span>
                      <input
                        type="range"
                        min="-80"
                        max="-10"
                        step="1"
                        value={input.gate.thresholdDb}
                        disabled={!input.gate.enabled}
                        aria-label={`${input.label} noise gate threshold`}
                        onChange={(event) => {
                          const thresholdDb = Number(event.target.value)
                          updateInput(input.id, (item) => ({
                            ...item,
                            gate: { ...item.gate, thresholdDb }
                          }))
                        }}
                      />
                      <output>{input.gate.thresholdDb} dB</output>
                    </label>
                  </div>

                  <div className="mixer-fx-group">
                    <label className="settings-checkbox">
                      <input
                        type="checkbox"
                        checked={input.compressor.enabled}
                        onChange={(event) =>
                          updateInput(input.id, (item) => ({
                            ...item,
                            compressor: {
                              ...item.compressor,
                              enabled: event.target.checked
                            }
                          }))
                        }
                      />
                      <span>Compressor</span>
                    </label>
                    <label className="mixer-mini-slider">
                      <span>Threshold</span>
                      <input
                        type="range"
                        min="-60"
                        max="0"
                        step="1"
                        value={input.compressor.thresholdDb}
                        disabled={!input.compressor.enabled}
                        aria-label={`${input.label} compressor threshold`}
                        onChange={(event) => {
                          const thresholdDb = Number(event.target.value)
                          updateInput(input.id, (item) => ({
                            ...item,
                            compressor: { ...item.compressor, thresholdDb }
                          }))
                        }}
                      />
                      <output>{input.compressor.thresholdDb} dB</output>
                    </label>
                    <label className="mixer-mini-slider">
                      <span>Ratio</span>
                      <input
                        type="range"
                        min="1"
                        max="20"
                        step="0.5"
                        value={input.compressor.ratio}
                        disabled={!input.compressor.enabled}
                        aria-label={`${input.label} compressor ratio`}
                        onChange={(event) => {
                          const ratio = Number(event.target.value)
                          updateInput(input.id, (item) => ({
                            ...item,
                            compressor: { ...item.compressor, ratio }
                          }))
                        }}
                      />
                      <output>{input.compressor.ratio.toFixed(1)}:1</output>
                    </label>
                    <output className="mixer-gr">
                      GR {(meter?.reductionDb ?? 0).toFixed(1)} dB
                    </output>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </section>

      <section className="settings-section">
        <h3>Output bus assignment</h3>
        {outputs.length === 0 ? (
          <p className="settings-hint">No output devices detected.</p>
        ) : (
          <div className="mixer-output-buses">
            {outputs.map((device) => (
              <label className="mixer-output-bus-row" key={device.deviceId}>
                <span title={device.label}>{device.label || 'Unnamed output'}</span>
                <select
                  value={resolveOutputBus(mixer, device.deviceId)}
                  aria-label={`Bus for ${device.label}`}
                  onChange={(event) => {
                    const nextBus = event.target.value
                    if (!isMixerBusId(nextBus)) return
                    onChangeMixer((current) => ({
                      ...current,
                      outputBuses: {
                        ...current.outputBuses,
                        [device.deviceId]: nextBus
                      }
                    }))
                  }}
                >
                  {MIXER_BUS_IDS.map((busId) => (
                    <option key={busId} value={busId}>
                      {busLabel(busId)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        )}
      </section>

      <section className="settings-section">
        <h3>Bus recorder</h3>
        <div className="mixer-recorder-row">
          <label className="mixer-record-select">
            <span>Source</span>
            <select
              value={mixer.recordBus}
              disabled={recordingState.recording}
              aria-label="Recording source bus"
              onChange={(event) => {
                const bus = event.target.value
                if (!isMixerBusId(bus)) return
                onChangeMixer((current) => ({ ...current, recordBus: bus }))
              }}
            >
              {MIXER_BUS_IDS.map((busId) => (
                <option key={busId} value={busId}>
                  {busLabel(busId)}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={`action-button mixer-record-button ${recordingState.recording ? 'is-recording' : ''}`}
            disabled={!running && !recordingState.recording}
            onClick={() => {
              if (recordingState.recording) onStopRecording()
              else onStartRecording(mixer.recordBus)
            }}
          >
            <span className="record-dot" />
            {recordingState.recording ? 'Stop recording' : 'Record'}
          </button>
          <output className="mixer-record-time">
            {formatRecordingDuration(recordingState.elapsedSeconds)}
          </output>
        </div>
        {recordingNotice && <p className="settings-hint" role="status">{recordingNotice}</p>}
      </section>
    </dialog>
  )
}
