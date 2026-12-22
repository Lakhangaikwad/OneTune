import { useEffect, useState } from 'react'
import type { EngineCommand } from '../shared/ipc'
import type {
  AudioDevice,
  EngineStatus,
  LatencyRecord
} from '../shared/types'
import './app.css'

const initialStatus: EngineStatus = {
  running: false,
  captureId: null,
  selectedOutputIds: [],
  error: null,
  cableOutputFound: false,
  cableInputFound: false,
  defaultOutputLooksCorrect: false
}

export function App() {
  const [outputs, setOutputs] = useState<AudioDevice[]>([])
  const [status, setStatus] = useState<EngineStatus>(initialStatus)
  const [selected, setSelected] = useState<string[]>([])
  const [delays, setDelays] = useState<Record<string, number>>({})
  const [latencies, setLatencies] = useState<LatencyRecord[]>([])

  useEffect(() => {
    const remove = window.onetune.onEngineMessage((message) => {
      if (
        typeof message !== 'object' ||
        message === null ||
        !('type' in message)
      ) {
        return
      }

      if (message.type === 'engine-ready') {
        send({ type: 'refresh-devices' })
      } else if (message.type === 'devices' && 'outputs' in message) {
        setOutputs(message.outputs as AudioDevice[])
      } else if (message.type === 'status' && 'status' in message) {
        setStatus(message.status as EngineStatus)
      } else if (message.type === 'latency' && 'record' in message) {
        setLatencies((current) => [
          ...current.slice(-11),
          message.record as LatencyRecord
        ])
      }
    })

    return remove
  }, [])

  function send(command: EngineCommand): void {
    window.onetune.sendEngineCommand(command)
  }

  function toggleOutput(deviceId: string): void {
    setSelected((current) =>
      current.includes(deviceId)
        ? current.filter((id) => id !== deviceId)
        : [...current, deviceId]
    )
  }

  function setDelay(deviceId: string, milliseconds: number): void {
    setDelays((current) => ({ ...current, [deviceId]: milliseconds }))
    send({ type: 'set-delay', deviceId, milliseconds })
  }

  return (
    <main>
      <header>
        <h1>OneTune</h1>
        <button
          type="button"
          onClick={() =>
            status.running
              ? send({ type: 'stop' })
              : send({ type: 'start', outputIds: selected })
          }
          disabled={!status.running && selected.length === 0}
        >
          {status.running ? 'Stop' : 'Start'}
        </button>
      </header>

      <section>
        <h2>Source</h2>
        <p>
          CABLE Output:{' '}
          {status.cableOutputFound ? 'Detected' : 'Not detected'}
        </p>
        <p>
          CABLE Input default:{' '}
          {status.cableInputFound ? 'Detected' : 'Not detected'}
        </p>
        {status.error && <p role="alert">{status.error}</p>}
      </section>

      <section>
        <div className="section-heading">
          <h2>Outputs</h2>
          <button type="button" onClick={() => send({ type: 'refresh-devices' })}>
            Refresh
          </button>
        </div>
        {outputs.length === 0 ? (
          <p>No eligible playback devices found.</p>
        ) : (
          outputs.map((device) => (
            <label className="device-row" key={device.deviceId}>
              <input
                type="checkbox"
                checked={selected.includes(device.deviceId)}
                onChange={() => toggleOutput(device.deviceId)}
              />
              <span className="device-name">{device.label || 'Unnamed device'}</span>
              {selected.includes(device.deviceId) && (
                <span className="delay-control">
                  <span>Delay</span>
                  <input
                    type="range"
                    min="0"
                    max="1000"
                    step="1"
                    value={delays[device.deviceId] ?? 0}
                    onChange={(event) =>
                      setDelay(device.deviceId, Number(event.target.value))
                    }
                  />
                  <output>{delays[device.deviceId] ?? 0} ms</output>
                </span>
              )}
            </label>
          ))
        )}
      </section>

      <section>
        <h2>Latency log</h2>
        {latencies.length === 0 ? (
          <p>Logs appear while sharing is running.</p>
        ) : (
          latencies.map((record) => (
            <p className="latency-row" key={`${record.deviceId}-${record.timestamp}`}>
              {record.deviceId.slice(0, 12)} | base{' '}
              {record.baseLatencySeconds?.toFixed(4) ?? 'n/a'} s | output{' '}
              {record.outputLatencySeconds?.toFixed(4) ?? 'n/a'} s | clock{' '}
              {record.contextCurrentTimeSeconds.toFixed(4)} s
            </p>
          ))
        )}
      </section>
    </main>
  )
}
