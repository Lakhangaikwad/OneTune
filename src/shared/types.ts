export interface AudioDevice {
  deviceId: string
  label: string
  kind: 'audioinput' | 'audiooutput'
}

export interface EngineStatus {
  running: boolean
  captureId: string | null
  selectedOutputIds: string[]
  error: string | null
  cableOutputFound: boolean
  cableInputFound: boolean
  defaultOutputLooksCorrect: boolean
}

export interface LatencyRecord {
  timestamp: number
  deviceId: string
  baseLatencySeconds: number | null
  outputLatencySeconds: number | null
  contextCurrentTimeSeconds: number
  wallClockTimeSeconds: number
}
