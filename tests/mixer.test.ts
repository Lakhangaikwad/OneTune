import { describe, expect, it } from 'vitest'
import {
  computeGateTargetGain,
  createExtraInput,
  createRecordingFileName,
  dbToLinear,
  formatRecordingDuration,
  getActiveBusesForInput,
  normalizeMixerSettings,
  PRIMARY_INPUT_ID,
  resolveOutputBus,
  shouldRouteInputToBus
} from '../src/engine/mixer'

describe('mixer helpers', () => {
  it('always ensures a primary CABLE Output input exists and clamps bounds', () => {
    const settings = normalizeMixerSettings({
      inputs: [
        {
          id: 'mic-1',
          deviceId: 'mic-id',
          label: 'USB Mic',
          isPrimary: false,
          enabled: true,
          volume: 1.5,
          muted: false,
          gate: { enabled: true, thresholdDb: -120 },
          compressor: { enabled: true, thresholdDb: 10, ratio: 40 },
          routes: { 'bus-a': false, 'bus-b': true }
        }
      ],
      outputBuses: {
        out1: 'bus-b',
        out2: 'invalid-bus'
      },
      recordBus: 'invalid-bus'
    })

    expect(settings.inputs[0]?.id).toBe(PRIMARY_INPUT_ID)
    expect(settings.inputs[0]?.routes).toEqual({ 'bus-a': true, 'bus-b': false })
    expect(settings.inputs[1]).toMatchObject({
      volume: 1,
      gate: { enabled: true, thresholdDb: -80 },
      compressor: { enabled: true, thresholdDb: 0, ratio: 20 },
      routes: { 'bus-a': false, 'bus-b': true }
    })
    expect(settings.outputBuses).toEqual({ out1: 'bus-b' })
    expect(settings.recordBus).toBe('bus-a')
  })

  it('resolves output bus assignment with Bus A fallback', () => {
    const settings = normalizeMixerSettings({
      outputBuses: { headphones: 'bus-b' }
    })
    expect(resolveOutputBus(settings, 'headphones')).toBe('bus-b')
    expect(resolveOutputBus(settings, 'speakers')).toBe('bus-a')
  })

  it('computes input-to-bus routing accounting for enabled and mute flags', () => {
    const input = createExtraInput('mic-1', 'USB Mic')
    expect(shouldRouteInputToBus(input, 'bus-a')).toBe(true)
    expect(shouldRouteInputToBus(input, 'bus-b')).toBe(false)
    expect(getActiveBusesForInput(input)).toEqual(['bus-a'])

    expect(shouldRouteInputToBus({ ...input, muted: true }, 'bus-a')).toBe(false)
    expect(shouldRouteInputToBus({ ...input, enabled: false }, 'bus-a')).toBe(false)
  })

  it('evaluates noise gate target gain against decibel threshold', () => {
    expect(dbToLinear(0)).toBe(1)
    expect(computeGateTargetGain(0.001, -40, false)).toBe(1)
    expect(computeGateTargetGain(0.001, -40, true)).toBe(0)
    expect(computeGateTargetGain(0.05, -40, true)).toBe(1)
  })

  it('formats recording durations and deterministic filenames', () => {
    expect(formatRecordingDuration(0)).toBe('00:00')
    expect(formatRecordingDuration(65.9)).toBe('01:05')
    expect(formatRecordingDuration(-5)).toBe('00:00')
    expect(
      createRecordingFileName('bus-b', new Date(2026, 11, 22, 9, 5, 3))
    ).toBe('onetune-bus-b-2026-12-22_09-05-03.webm')
  })
})
