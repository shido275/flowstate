import { getBeatBlob } from './storage'

/**
 * Beat files are audio: a few megabytes at least, often tens. Reading one out of
 * the browser's store on the tap and only then starting it is what made the dock
 * feel slow. Every surface asks this cache instead, so a song that is open has
 * already read its beat and holds an <audio> element with the audio buffered —
 * the tap only has to play it.
 *
 * One element per surface keeps the dock, the strip and the booth from pausing
 * each other, while they all share the single read.
 */
export interface BeatAudio {
  url: string
  audio: HTMLAudioElement
}

/** Enough for the song being edited plus the ones just left. */
const MAX_CACHED = 4
const urls = new Map<string, string>()
const reads = new Map<string, Promise<string | null>>()
const players = new Map<string, HTMLAudioElement>()

function isPlaying(url: string): boolean {
  for (const audio of players.values()) {
    if (audio.src === url && !audio.paused) return true
  }
  return false
}

function evict(): void {
  for (const [id, url] of [...urls]) {
    if (urls.size <= MAX_CACHED) return
    if (isPlaying(url)) continue
    urls.delete(id)
    reads.delete(id)
    for (const [key, audio] of [...players]) {
      if (audio.src !== url) continue
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
      players.delete(key)
    }
    URL.revokeObjectURL(url)
  }
}

function startRead(id: string): Promise<string | null> {
  const pending = getBeatBlob(id)
    .then((blob) => {
      if (!blob) return null
      const url = URL.createObjectURL(blob)
      urls.set(id, url)
      evict()
      return url
    })
    .catch(() => null)
  reads.set(id, pending)
  return pending
}

/**
 * The warmed player for a beat file, or null when the file is not on this
 * device. `slot` names the surface asking, so each keeps its own play state.
 */
export function beatSource(id: string, slot = 'beat'): Promise<BeatAudio | null> {
  const key = `${slot}:${id}`
  const read = reads.get(id) ?? startRead(id)
  return read.then((url) => {
    if (!url) return null
    let audio = players.get(key)
    if (!audio || audio.src !== url) {
      audio = new Audio(url)
      audio.preload = 'auto'
      audio.loop = true
      // Buffer now, so the tap is not the first thing the file has ever heard of.
      audio.load()
      players.set(key, audio)
    }
    return { url, audio }
  })
}

/** Read a beat ahead of the tap. Safe to call on every render of a surface. */
export function warmBeat(id: string | null | undefined, slots: string[] = ['beat']): void {
  if (!id) return
  for (const slot of slots) void beatSource(id, slot).catch(() => undefined)
}

/** Drop a beat that was replaced or deleted, so its memory goes with it. */
export function forgetBeat(id: string): void {
  reads.delete(id)
  const url = urls.get(id)
  if (!url) return
  urls.delete(id)
  for (const [key, audio] of [...players]) {
    if (audio.src !== url) continue
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
    players.delete(key)
  }
  URL.revokeObjectURL(url)
}
