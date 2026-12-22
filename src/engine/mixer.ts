import {
  DEFAULT_MIXER_SETTINGS,
  MIXER_BUS_IDS,
  type MixerBusId,
  type MixerInputSettings,
  type MixerSettings
} from '../shared/types'

export const PRIMARY_INPUT_ID = 'primary-cable'

export function isMixerBusId(value: unknown): value is MixerBusId {
  return value === 'bus-a' || value === 'bus-b'
}

export function busLabel(busId: MixerBusId): string {
  return busId === 'bus-a' ? 'Bus A' : 'Bus B'
}

export function dbToLinear(decibels: number): number {
  if (!Number.isFinite(decibels)) return 0
  return Math.pow(10, decibels / 20)
}

export function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, value))
}

export function createPrimaryInput(deviceId = '', label = 'CABLE Output'): MixerInputSettings {
  return {
    id: PRIMARY_INPUT_ID,
    deviceId,
    label,
    isPrimary: true,
    enabled: true,
    volume: 1,
    muted: false,
    gate: { enabled: false, thresholdDb: -45 },
    compressor: { enabled: false, thresholdDb: -18, ratio: 4 },
    routes: { 'bus-a': true, 'bus-b': false }
  }
}

export function createExtraInput(deviceId: string, label: string): MixerInputSettings {
  return {
    id: `input-${deviceId}`,
    deviceId,
    label: label || 'Unnamed input',
    isPrimary: false,
    enabled: true,
    volume: 1,
    muted: false,
    gate: { enabled: false, thresholdDb: -45 },
    compressor: { enabled: false, thresholdDb: -18, ratio: 4 },
    routes: { 'bus-a': true, 'bus-b': false }
  }
}

export function normalizeMixerInput(input: unknown): MixerInputSettings | null {
  if (typeof input !== 'object' || input === null) return null
  const raw = input as Partial<MixerInputSettings>
  if (typeof raw.id !== 'string' || !raw.id) return null
  const isPrimary = raw.isPrimary === true || raw.id === PRIMARY_INPUT_ID
  const rawRoutes =
    typeof raw.routes === 'object' && raw.routes !== null
      ? (raw.routes as Partial<Record<MixerBusId, unknown>>)
      : {}
  const rawGate =
    typeof raw.gate === 'object' && raw.gate !== null ? raw.gate : undefined
  const rawComp =
    typeof raw.compressor === 'object' && raw.compressor !== null
      ? raw.compressor
      : undefined

  return {
    id: raw.id,
    deviceId: typeof raw.deviceId === 'string' ? raw.deviceId : '',
    label: typeof raw.label === 'string' && raw.label ? raw.label : isPrimary ? 'CABLE Output' : 'Unnamed input',
    isPrimary,
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
    volume: clampNumber(raw.volume, 1, 0, 1),
    muted: typeof raw.muted === 'boolean' ? raw.muted : false,
    gate: {
      enabled: typeof rawGate?.enabled === 'boolean' ? rawGate.enabled : false,
      thresholdDb: clampNumber(rawGate?.thresholdDb, -45, -80, -10)
    },
    compressor: {
      enabled: typeof rawComp?.enabled === 'boolean' ? rawComp.enabled : false,
      thresholdDb: clampNumber(rawComp?.thresholdDb, -18, -60, 0),
      ratio: clampNumber(rawComp?.ratio, 4, 1, 20)
    },
    routes: {
      'bus-a': typeof rawRoutes['bus-a'] === 'boolean' ? rawRoutes['bus-a'] : isPrimary,
      'bus-b': typeof rawRoutes['bus-b'] === 'boolean' ? rawRoutes['bus-b'] : false
    }
  }
}

export function normalizeMixerSettings(input: unknown): MixerSettings {
  const raw =
    typeof input === 'object' && input !== null
      ? (input as Partial<MixerSettings>)
      : {}

  const normalizedInputs = Array.isArray(raw.inputs)
    ? raw.inputs
        .map((item) => normalizeMixerInput(item))
        .filter((item): item is MixerInputSettings => item !== null)
    : []

  const hasPrimary = normalizedInputs.some((item) => item.id === PRIMARY_INPUT_ID)
  const inputs = hasPrimary ? normalizedInputs : [createPrimaryInput(), ...normalizedInputs]

  const outputBuses: Record<string, MixerBusId> = {}
  if (typeof raw.outputBuses === 'object' && raw.outputBuses !== null) {
    for (const [deviceId, bus] of Object.entries(raw.outputBuses)) {
      if (deviceId && isMixerBusId(bus)) {
        outputBuses[deviceId] = bus
      }
    }
  }

  return {
    inputs,
    outputBuses,
    recordBus: isMixerBusId(raw.recordBus) ? raw.recordBus : DEFAULT_MIXER_SETTINGS.recordBus
  }
}

export function resolveOutputBus(mixer: MixerSettings, deviceId: string): MixerBusId {
  const assigned = mixer.outputBuses[deviceId]
  return isMixerBusId(assigned) ? assigned : 'bus-a'
}

export function shouldRouteInputToBus(
  input: MixerInputSettings,
  busId: MixerBusId
): boolean {
  return input.enabled && !input.muted && input.routes[busId] === true
}

export function computeGateTargetGain(
  peak: number,
  thresholdDb: number,
  enabled: boolean
): number {
  if (!enabled) return 1
  return peak >= dbToLinear(thresholdDb) ? 1 : 0
}

export function formatRecordingDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0))
  const mins = Math.floor(total / 60)
  const secs = total % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export function getActiveBusesForInput(input: MixerInputSettings): MixerBusId[] {
  return MIXER_BUS_IDS.filter((busId) => input.routes[busId])
}

export function createRecordingFileName(busId: MixerBusId, date = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`
  return `onetune-${busId}-${stamp}.webm`
}
