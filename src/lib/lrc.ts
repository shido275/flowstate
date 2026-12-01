/**
 * Timed lyrics: the `.lrc` that players read, built from stamps the writer taps
 * against the beat. The same text is what LRCLIB publishes.
 */
export interface SyncPoint {
  /** When the line starts, in milliseconds from the top of the track. */
  at: number
  text: string
}

/** `[mm:ss.xx]` — the only timestamp shape LRC players agree on. */
export function lrcStamp(ms: number): string {
  const safe = Math.max(0, Math.round(ms))
  const minutes = Math.floor(safe / 60_000)
  const seconds = Math.floor((safe % 60_000) / 1000)
  const centis = Math.floor((safe % 1000) / 10)
  return `[${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centis).padStart(2, '0')}]`
}

const STAMP_RE = /^\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/

export function parseLrc(text: string): SyncPoint[] {
  const points: SyncPoint[] = []
  for (const raw of text.split(/\r?\n/)) {
    const match = raw.match(STAMP_RE)
    if (!match) continue
    const fraction = match[3] ? Number(match[3].padEnd(3, '0')) : 0
    points.push({
      at: Number(match[1]) * 60_000 + Number(match[2]) * 1000 + fraction,
      text: raw.slice(match[0].length).trim(),
    })
  }
  return points.sort((a, b) => a.at - b.at)
}

export interface LrcInput {
  title: string
  artist?: string
  album?: string
  points: SyncPoint[]
}

/** The whole file. Blank lines are dropped; the rest keep their order in time. */
export function buildLrc({ title, artist, album, points }: LrcInput): string {
  const header = [`[ti:${title.trim() || 'Untitled song'}]`, `[ar:${(artist ?? '').trim() || 'Unknown artist'}]`]
  if (album?.trim()) header.push(`[al:${album.trim()}]`)
  header.push('[re:Flowstate]')
  const body = points
    .filter((point) => point.text.trim())
    .sort((a, b) => a.at - b.at)
    .map((point) => `${lrcStamp(point.at)}${point.text.trim()}`)
  return [...header, ...body].join('\n')
}

/** The lyrics without timestamps, for the field LRCLIB asks for beside the LRC. */
export function plainFromPoints(points: SyncPoint[]): string {
  return points
    .map((point) => point.text.trim())
    .filter(Boolean)
    .join('\n')
}

/**
 * How long the track has to be for LRCLIB, in seconds. The last stamped line
 * plus one bar is the honest guess when nothing measures the audio.
 */
export function trackSeconds(points: SyncPoint[], bpm: number): number {
  const last = points.reduce((max, point) => Math.max(max, point.at), 0)
  const bar = (60_000 / Math.max(40, bpm)) * 4
  return Math.max(1, Math.min(3600, Math.round((last + bar) / 1000)))
}

/** Even stamps on the beat, so there is a timeline to nudge before tapping. */
export function spreadByTempo(points: SyncPoint[], bpm: number, startMs = 0): SyncPoint[] {
  const bar = (60_000 / Math.max(40, bpm)) * 4
  return points.map((point, index) => ({ ...point, at: Math.round(startMs + index * bar) }))
}
