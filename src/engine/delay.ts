export function millisecondsToSeconds(milliseconds: number): number {
  if (!Number.isFinite(milliseconds)) return 0
  return Math.min(1000, Math.max(0, milliseconds)) / 1000
}

export function rampParameter(
  parameter: AudioParam,
  value: number,
  contextTime: number,
  durationSeconds = 0.02
): void {
  parameter.cancelScheduledValues(contextTime)
  parameter.setValueAtTime(parameter.value, contextTime)
  parameter.linearRampToValueAtTime(value, contextTime + durationSeconds)
}
