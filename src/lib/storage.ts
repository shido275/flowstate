import type { AppState, CoverArt, Genre, Song } from '../types'
import {
  DEFAULT_COVER_TYPE,
  DEFAULT_FOLDER,
  DEFAULT_SETTINGS,
  GENRE_OPTIONS,
  emptyState,
  todayKey,
} from '../types'
import { readSongBeat } from './beatSources'

export const STATE_KEY = 'flowstate.state.v1'
const DEVICE_KEY = 'flowstate.device.v1'
const OWNER_KEY = 'flowstate.owner.v1'

let cachedDevice: string | null = null

/**
 * A stable id for this browser. Takes carry it so another device can say where
 * the audio lives instead of silently offering a play button that cannot work.
 */
export function deviceId(): string {
  if (cachedDevice) return cachedDevice
  try {
    const stored = localStorage.getItem(DEVICE_KEY)
    if (stored) return (cachedDevice = stored)
    const created = `dev-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
    localStorage.setItem(DEVICE_KEY, created)
    return (cachedDevice = created)
  } catch {
    // Storage unavailable: a per-session id is enough to tell takes apart.
    return (cachedDevice = `dev-session-${Math.random().toString(36).slice(2, 8)}`)
  }
}

/** Which account this browser's library was last synced to. */
export function loadOwnerId(): string | null {
  try {
    return localStorage.getItem(OWNER_KEY)
  } catch {
    return null
  }
}

export function saveOwnerId(id: string | null): void {
  try {
    if (id) localStorage.setItem(OWNER_KEY, id)
    else localStorage.removeItem(OWNER_KEY)
  } catch {
    // Nothing to do: the guard only needs to work when storage does.
  }
}

function numberMap(input: unknown): Record<string, number> {
  if (!input || typeof input !== 'object') return {}
  return Object.fromEntries(
    Object.entries(input as Record<string, unknown>).filter(
      (entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1]),
    ),
  )
}

/**
 * Songs written before the field was renamed carry `vibe` instead of `genre`.
 * That old key also travelled into JSON backups and into the `doc` of every
 * cloud row, so each read folds it over: the choice is kept, and the key is
 * dropped so the next save writes only `genre`.
 *
 * Every song that reaches the state or the merge goes through here, so a stored
 * library migrates in place without a separate pass over localStorage.
 */
/**
 * Genres that were removed from the picker once real genres arrived. A stored
 * song keeps its meaning: trap and drill were both hip-hop records, and the two
 * writing styles fold into the nearest genre rather than resetting to a default.
 */
const RETIRED_GENRES: Record<string, Genre> = {
  trap: 'hiphop',
  drill: 'hiphop',
  lyrical: 'hiphop',
  melodic: 'rnb',
}

/**
 * A genre this version knows, a retired one folded forward, or null. Both keys
 * of a song go through here: `genre` is current and `vibe` is the pre-rename one.
 */
function readGenre(candidate: unknown): Genre | null {
  if (typeof candidate !== 'string') return null
  if (GENRE_OPTIONS.includes(candidate as Genre)) return candidate as Genre
  return RETIRED_GENRES[candidate] ?? null
}

export function normalizeSong(song: Song): Song {
  const legacy = song as Song & { vibe?: unknown }
  // A half-written doc can carry an unusable `genre` (`''`, null) next to a
  // usable `vibe`; only fall back to the default when neither one is a genre.
  const genre: Genre = readGenre(legacy.genre) ?? readGenre(legacy.vibe) ?? 'hiphop'
  const text = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim() ? value : undefined
  const cover = song.cover
  const next: Song & { vibe?: unknown; cover?: CoverArt } = {
    ...song,
    genre,
    artist: text(song.artist),
    album: text(song.album),
    year: text(song.year),
    producer: text(song.producer),
    // A hand-edited backup or an older draft can carry a cover with no type; the
    // id still points at an image, so keep it and assume a JPEG.
    cover:
      cover && typeof cover.id === 'string' && cover.id
        ? { id: cover.id, type: typeof cover.type === 'string' && cover.type ? cover.type : DEFAULT_COVER_TYPE }
        : undefined,
    // A link with no provider, or a file with no blob id, would show a beat that
    // can never open; those are dropped rather than carried forward.
    beat: readSongBeat(song.beat),
    takes: Array.isArray(song.takes) ? song.takes : [],
    sections: song.sections.map((section) => ({
      ...section,
      lines: (section.lines ?? []).map((line) => ({
        ...line,
        drafts: Array.isArray(line.drafts) ? line.drafts : [],
        takes: Array.isArray(line.takes) ? line.takes : [],
      })),
    })),
  }
  delete next.vibe
  return next
}

/** Fills in anything an older save (or a hand-edited backup) is missing. */
export function normalizeState(parsed: Partial<AppState> | null | undefined): AppState {
  const base = emptyState()
  if (!parsed) return base
  const songs = Array.isArray(parsed.songs)
    ? parsed.songs
        .filter((s): s is Song => !!s && typeof s.id === 'string' && Array.isArray(s.sections))
        .map(normalizeSong)
    : []
  // A group removed here stays removed: the name is filtered out of a save that
  // still lists it, including one written by a device that has not synced yet.
  const removedFolders = numberMap(parsed.removedFolders)
  return {
    version: 1,
    songs,
    removedFolders,
    folders: (Array.isArray(parsed.folders) && parsed.folders.length ? parsed.folders : base.folders).filter(
      (name) => name === DEFAULT_FOLDER || !(name in removedFolders),
    ),
    settings: { ...DEFAULT_SETTINGS, ...(parsed.settings ?? {}) },
    streak: {
      days: Array.isArray(parsed.streak?.days) ? parsed.streak!.days : [],
      best: typeof parsed.streak?.best === 'number' ? parsed.streak!.best : 0,
    },
    vault: Array.isArray(parsed.vault)
      ? parsed.vault.filter((v) => !!v && typeof v.id === 'string' && typeof v.text === 'string')
      : [],
    lexicon:
      parsed.lexicon && typeof parsed.lexicon === 'object'
        ? Object.fromEntries(
            Object.entries(parsed.lexicon).filter(
              (entry): entry is [string, string] => typeof entry[1] === 'string',
            ),
          )
        : {},
    lexiconAt: numberMap(parsed.lexiconAt),
    removedVault: numberMap(parsed.removedVault),
    removedLexicon: numberMap(parsed.removedLexicon),
  }
}

export function parseState(raw: string | null): AppState | null {
  if (!raw) return null
  try {
    return normalizeState(JSON.parse(raw) as Partial<AppState>)
  } catch {
    return null
  }
}

export function loadState(): AppState {
  try {
    return parseState(localStorage.getItem(STATE_KEY)) ?? emptyState()
  } catch {
    return emptyState()
  }
}

export function saveState(state: AppState): boolean {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(state))
    return true
  } catch {
    return false
  }
}

export interface StorageInfo {
  /** Bytes used by Flowstate's own localStorage keys. */
  localBytes: number
  /** Whole-origin usage reported by the browser, when it will say. */
  usage: number | null
  quota: number | null
}

export async function storageInfo(): Promise<StorageInfo> {
  let localBytes = 0
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key) continue
      localBytes += key.length + (localStorage.getItem(key)?.length ?? 0)
    }
  } catch {
    localBytes = 0
  }
  let usage: number | null = null
  let quota: number | null = null
  try {
    const estimate = await navigator.storage?.estimate?.()
    if (estimate) {
      usage = estimate.usage ?? null
      quota = estimate.quota ?? null
    }
  } catch {
    // The browser declined to estimate; the local byte count still tells the story.
  }
  return { localBytes, usage, quota }
}

export function recordWritingDay(state: AppState): AppState {
  const day = todayKey()
  if (state.streak.days.includes(day)) return state
  const days = [...state.streak.days, day].slice(-400)
  return { ...state, streak: { days, best: Math.max(state.streak.best, days.length) } }
}

export function formatRelative(ts: number): string {
  const diff = Date.now() - ts
  if (diff < 45_000) return 'just now'
  if (diff < 60 * 60_000) return `${Math.round(diff / 60_000)}m ago`
  if (diff < 24 * 60 * 60_000) return `${Math.round(diff / 3_600_000)}h ago`
  if (diff < 7 * 24 * 60 * 60_000) return `${Math.round(diff / 86_400_000)}d ago`
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function greeting(): string {
  const h = new Date().getHours()
  if (h < 5) return 'Still up'
  if (h < 12) return 'Good morning'
  if (h < 17) return 'Good afternoon'
  if (h < 22) return 'Good evening'
  return 'Late night'
}

/* ------------------------------ takes storage ----------------------------- */

const DB_NAME = 'flowstate'
/** v2 added the covers store; v3 the beats store. Takes and audio are untouched. */
const DB_VERSION = 3
const TAKES = 'takes'
const COVERS = 'covers'
const BEATS = 'beats'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(TAKES)) db.createObjectStore(TAKES)
      if (!db.objectStoreNames.contains(COVERS)) db.createObjectStore(COVERS)
      if (!db.objectStoreNames.contains(BEATS)) db.createObjectStore(BEATS)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function putBlob(store: string, id: string, blob: Blob): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite')
    tx.objectStore(store).put(blob, id)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
  db.close()
}

async function readBlob(store: string, id: string): Promise<Blob | null> {
  const db = await openDb()
  const blob = await new Promise<Blob | null>((resolve, reject) => {
    const tx = db.transaction(store, 'readonly')
    const req = tx.objectStore(store).get(id)
    req.onsuccess = () => resolve((req.result as Blob) ?? null)
    req.onerror = () => reject(req.error)
  })
  db.close()
  return blob
}

async function dropBlob(store: string, id: string): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite')
    tx.objectStore(store).delete(id)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
  db.close()
}

export const putTakeBlob = (id: string, blob: Blob): Promise<void> => putBlob(TAKES, id, blob)
export const getTakeBlob = (id: string): Promise<Blob | null> => readBlob(TAKES, id)
export const deleteTakeBlob = (id: string): Promise<void> => dropBlob(TAKES, id)

// A take's audio is sent to the account once. Remembering that here is what
// keeps a reload from uploading the same megabytes again; the mark is per
// browser, like the audio it describes, and losing it only costs one re-send.
const TAKE_UPLOADS = 'flowstate.takes.uploaded'

/** Fired when the marks change, so a take list can redraw where a take lives. */
export const TAKE_UPLOADS_EVENT = 'flowstate:takes-changed'

function readTakeUploads(): Set<string> {
  try {
    const stored = localStorage.getItem(TAKE_UPLOADS)
    const ids: unknown = stored ? JSON.parse(stored) : []
    return new Set(
      Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [],
    )
  } catch {
    return new Set()
  }
}

export const takeUploaded = (id: string): boolean => readTakeUploads().has(id)

export function markTakeUploaded(id: string): void {
  try {
    const ids = readTakeUploads()
    if (!ids.has(id)) {
      ids.add(id)
      localStorage.setItem(TAKE_UPLOADS, JSON.stringify([...ids]))
    }
  } catch {
    // Private mode: the audio still syncs, it is just sent again next visit.
  }
  // A success supersedes whatever an earlier attempt failed on.
  clearTakeUploadFailure(id)
  sendingTakes.delete(id)
  announceTakeUploads()
}

/** Forgets every mark, for when the account's copy has been erased. */
export function forgetTakeUploads(): void {
  try {
    localStorage.removeItem(TAKE_UPLOADS)
    localStorage.removeItem(TAKE_FAILURES)
  } catch {
    // Nothing stored, nothing to forget.
  }
  sendingTakes.clear()
  announceTakeUploads()
}

/* --------------------------- take upload reporting ------------------------- */

/**
 * Why a take's audio is not in the account, kept across reloads. Without this a
 * take the account will never accept would re-send its megabytes on every sync
 * pass for as long as the tab stayed open.
 */
export interface TakeUploadFailure {
  /** A clause the booth can read after "Upload failed — ". */
  reason: string
  at: number
  /** Tries since the last success or retry; a second failure parks the take. */
  attempts: number
  /** True once automatic tries have stopped until someone presses Retry. */
  parked: boolean
}

const TAKE_FAILURES = 'flowstate.takes.failed'
/** Enough to tell a dropped connection from a take this account will never take. */
const MAX_TAKE_UPLOAD_TRIES = 2

/** Sending is only true while an upload call is in flight, so it is not stored. */
const sendingTakes = new Set<string>()

export const takeUploading = (id: string): boolean => sendingTakes.has(id)

function readTakeFailures(): Record<string, TakeUploadFailure> {
  try {
    const stored = localStorage.getItem(TAKE_FAILURES)
    const parsed: unknown = stored ? JSON.parse(stored) : null
    if (!parsed || typeof parsed !== 'object') return {}
    const records: Record<string, TakeUploadFailure> = {}
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      const record = value as Partial<TakeUploadFailure>
      if (typeof record?.reason !== 'string') continue
      records[id] = {
        reason: record.reason,
        at: typeof record.at === 'number' ? record.at : 0,
        attempts: typeof record.attempts === 'number' ? record.attempts : 1,
        parked: record.parked === true,
      }
    }
    return records
  } catch {
    return {}
  }
}

function writeTakeFailures(records: Record<string, TakeUploadFailure>): void {
  try {
    if (Object.keys(records).length) localStorage.setItem(TAKE_FAILURES, JSON.stringify(records))
    else localStorage.removeItem(TAKE_FAILURES)
  } catch {
    // Private mode: the failure is still shown for this session.
  }
}

export const takeUploadFailure = (id: string): TakeUploadFailure | null =>
  readTakeFailures()[id] ?? null

/** True when no further attempt is made until the booth asks for one. */
export const takeUploadParked = (id: string): boolean => takeUploadFailure(id)?.parked === true

function announceTakeUploads(): void {
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(TAKE_UPLOADS_EVENT))
  } catch {
    // No document to tell.
  }
}

export function beginTakeUpload(id: string): void {
  if (sendingTakes.has(id)) return
  sendingTakes.add(id)
  announceTakeUploads()
}

export function endTakeUpload(id: string): void {
  if (!sendingTakes.delete(id)) return
  announceTakeUploads()
}

/**
 * Records one failed attempt. A refusal that waiting cannot fix (no bucket, over
 * the size limit, not allowed) parks the take at once; a second soft failure
 * does too, so a flaky upload costs two tries rather than one per poll.
 */
export function recordTakeUploadFailure(
  id: string,
  reason: string,
  permanent: boolean,
): TakeUploadFailure {
  const previous = takeUploadFailure(id)
  const attempts = (previous?.attempts ?? 0) + 1
  const record: TakeUploadFailure = {
    reason,
    at: Date.now(),
    attempts,
    parked: permanent || attempts >= MAX_TAKE_UPLOAD_TRIES,
  }
  const records = readTakeFailures()
  records[id] = record
  writeTakeFailures(records)
  sendingTakes.delete(id)
  announceTakeUploads()
  return record
}

/** Pressing Retry: the next pass is allowed to send this take again. */
export function clearTakeUploadFailure(id: string): void {
  const records = readTakeFailures()
  if (!(id in records)) return
  delete records[id]
  writeTakeFailures(records)
  announceTakeUploads()
}

/* ------------------------------- beat storage ----------------------------- */

// A beat the writer chose on this device lives beside the takes: it is audio, it
// can be several megabytes, and it never travels to the account.
export const putBeatBlob = (id: string, blob: Blob): Promise<void> => putBlob(BEATS, id, blob)
export const getBeatBlob = (id: string): Promise<Blob | null> => readBlob(BEATS, id)
export const deleteBeatBlob = (id: string): Promise<void> => dropBlob(BEATS, id)

/* ------------------------------ cover storage ----------------------------- */

// A cover is cached here like a take is, but unlike audio it also travels: with
// sync on, the image is copied to the account's Storage bucket, so every
// signed-in device and every collaborator downloads it once and sees the art.
const coverListeners = new Set<(id: string) => void>()

/** Told when a cover blob is written or removed, so art already on screen reloads. */
export function onCoverChanged(listener: (id: string) => void): () => void {
  coverListeners.add(listener)
  return () => {
    coverListeners.delete(listener)
  }
}

function announceCover(id: string) {
  for (const listener of coverListeners) {
    try {
      listener(id)
    } catch {
      // A UI listener that throws must not fail the write.
    }
  }
}

export const getCoverBlob = (id: string): Promise<Blob | null> => readBlob(COVERS, id)

export async function putCoverBlob(id: string, blob: Blob): Promise<void> {
  await putBlob(COVERS, id, blob)
  announceCover(id)
}

export async function deleteCoverBlob(id: string): Promise<void> {
  await dropBlob(COVERS, id)
  announceCover(id)
}
