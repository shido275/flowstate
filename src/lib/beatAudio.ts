import { downloadBeatAudio } from './cloud/beats'
import { cloudConfigured, loadSupabase } from './cloud/client'
import { getBeatBlob, markBeatUploaded, putBeatBlob } from './storage'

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

/**
 * A beat this device does not have may still be in the account: another device
 * picked it, or this browser's site data was cleared. Nothing here is fatal —
 * signed out, offline, no bucket or a beat that was never uploaded all answer
 * null, and the surface says the audio is not available.
 */
async function fetchAccountBeat(songId: string, id: string): Promise<Blob | null> {
  if (!cloudConfigured) return null
  const client = await loadSupabase().catch(() => null)
  if (!client) return null
  const { data } = await client.auth.getSession()
  if (!data.session) return null
  try {
    const blob = await downloadBeatAudio(client, songId, id)
    if (!blob) return null
    // The account demonstrably holds this audio, so it must not be sent back on
    // the next sync pass.
    markBeatUploaded(id)
    return blob
  } catch {
    return null
  }
}

/**
 * The warmed player for a beat, from this device or, when only the account has
 * it, fetched once and cached beside the local beats. Sync normally brings the
 * file down ahead of time; this covers a beat the last pass has not reached, so
 * only that case pays for the download on the tap.
 */
export async function beatAudioFor(
  songId: string,
  id: string,
  slot = 'beat',
): Promise<BeatAudio | null> {
  const local = await beatSource(id, slot)
  if (local) return local
  // A failed local read is cached too, and it would answer null forever; drop it
  // so the blob that arrives from the account gets an object URL of its own.
  reads.delete(id)
  const blob = await fetchAccountBeat(songId, id)
  if (!blob) return null
  await putBeatBlob(id, blob).catch(() => undefined)
  return beatSource(id, slot)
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
