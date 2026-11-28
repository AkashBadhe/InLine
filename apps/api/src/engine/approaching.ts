export interface ApproachingThresholds {
  positions: number | null;
  minutes: number | null;
}

/** True when the entry is within the position or minutes threshold. Both null disables it. */
export function isApproaching(
  position: number,
  etaMinutes: number | null,
  thresholds: ApproachingThresholds,
): boolean {
  if (thresholds.positions != null && position <= thresholds.positions) return true;
  if (thresholds.minutes != null && etaMinutes != null && etaMinutes <= thresholds.minutes) return true;
  return false;
}
