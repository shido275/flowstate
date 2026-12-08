/** The tempo range the studio accepts. */
export const BPM_MIN = 40
export const BPM_MAX = 220

/** A written tempo, rounded and held inside the range. */
export function clampBpm(n: number): number {
  return Math.min(BPM_MAX, Math.max(BPM_MIN, Math.round(n)))
}

/**
 * The tempo to apply while the writer is still typing: only once the digits
 * already spell a real tempo, so the "1" that starts 140 never becomes 40.
 */
export function liveBpm(draft: string): number | null {
  const digits = draft.trim()
  if (!/^\d{1,3}$/.test(digits)) return null
  const bpm = Number(digits)
  return bpm >= BPM_MIN && bpm <= BPM_MAX ? bpm : null
}

/**
 * What the field settles on when the writer leaves it. A half-typed or empty
 * draft keeps the tempo that was already there.
 */
export function settleBpm(draft: string, current: number): number {
  const parsed = Number(draft)
  return draft.trim() && Number.isFinite(parsed) && parsed > 0 ? clampBpm(parsed) : current
}
