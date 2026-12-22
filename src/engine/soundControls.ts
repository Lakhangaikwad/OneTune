import type { EqPreset, SoundMode } from '../shared/types'

export const EQ_BAND_FREQUENCIES = [
  31,
  62,
  125,
  250,
  500,
  1000,
  2000,
  4000,
  8000,
  16000
] as const

export const EQ_PRESETS: Record<Exclude<EqPreset, 'custom'>, number[]> = {
  flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  'bass-boost': [5, 4, 3, 1, 0, 0, 0, 0, 0, 0],
  vocal: [-2, -1, 0, 2, 3, 3, 2, 0, -1, -2],
  bright: [-1, 0, 0, 0, 0, 1, 2, 3, 3, 2],
  warm: [2, 1, 0, -1, -2, -1, 0, 1, 1, 0]
}

export type SoundModeMatrix = readonly [number, number, number, number]

const SOUND_MODE_MATRICES: Record<SoundMode, SoundModeMatrix> = {
  normal: [1, 0, 0, 1],
  'left-only': [0.5, 0, 0.5, 0],
  'right-only': [0, 0.5, 0, 0.5],
  mono: [0.5, 0.5, 0.5, 0.5],
  swap: [0, 1, 1, 0],
  wide: [1.25, -0.25, -0.25, 1.25]
}

export function getSoundModeMatrix(mode: SoundMode): SoundModeMatrix {
  return SOUND_MODE_MATRICES[mode]
}

export function getBalanceGains(balance: number): readonly [number, number] {
  const bounded = Math.min(1, Math.max(-1, balance))
  return bounded < 0 ? [1, 1 + bounded] : [1 - bounded, 1]
}

export function getSurroundMix(positionX: number, positionY: number): {
  dry: number
  wet: number
  radius: number
} {
  const radius = Math.min(1, Math.hypot(positionX, positionY))
  const amount = (radius * Math.PI) / 2
  return {
    dry: Math.cos(amount),
    wet: Math.sin(amount),
    radius
  }
}
