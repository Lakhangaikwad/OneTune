export function estimateDriftCorrectionMs(
  referenceBaselineOffsetMs: number,
  referenceCurrentOffsetMs: number,
  deviceBaselineOffsetMs: number,
  deviceCurrentOffsetMs: number
): number {
  const baselineDifference =
    deviceBaselineOffsetMs - referenceBaselineOffsetMs
  const currentDifference = deviceCurrentOffsetMs - referenceCurrentOffsetMs
  return baselineDifference - currentDifference
}
