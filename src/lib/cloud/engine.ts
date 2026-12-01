import type { SupabaseClient } from '@supabase/supabase-js'
import type { AppState, Song } from '../../types'
import { coverPath, isCoverPath, isMissingBucket } from './covers'
import {
  isSongRow,
  mergePrefs,
  mergeSongs,
  prefsFromState,
  songTime,
  type PrefsDoc,
  type RemotePrefs,
  type RemoteSong,
} from './sync'

export type SyncMode = 'full' | 'push'
export type SyncStatus = 'syncing' | 'synced' | 'error' | 'offline'

export const POLL_MS = 45_000
export const PUSH_DEBOUNCE_MS = 1400
const RETRY_MS = 600
/** How many times a rejected push may be retried before it is reported. */
const MAX_RETRIES = 3
/** Overlap on incremental reads, so a clock a second behind cannot skip a row. */
const PULL_OVERLAP_MS = 1000
/** How long a cover that failed to move waits before it is tried again. */
const ART_RETRY_MS = 60_000
/**
 * Art is uploaded just after its song, so the other device can see the new cover
 * id before the image is there. That is a few seconds, not a failure: retry soon,
 * where a real error waits the full minute.
 */
const ART_MISS_RETRY_MS = 10_000
/**
 * Finding an image that nothing points at means listing the bucket, so a full
 * pass does that now and then instead of on every 45-second poll.
 */
const ART_SWEEP_MS = 10 * 60_000
/**
 * A project without the bucket fails every single picture, which used to look
 * exactly like art that simply had not arrived yet.
 */
const ART_SETUP_MESSAGE =
  'Cover art cannot sync until the “covers” bucket exists. Apply supabase/migrations/0005_cover_art.sql to the project, then sync again.'

const OFFLINE_MESSAGE = 'Could not reach the cloud. Your work is still saved here.'

export interface SyncDeps {
  getClient: () => SupabaseClient | null
  getUserId: () => string | null
  isSignedIn: () => boolean
  getState: () => AppState
  apply: (patch: Partial<AppState>) => void
  onStatus: (status: SyncStatus) => void
  onSynced: (at: number) => void
  onError: (message: string | null) => void
  online?: () => boolean
  now?: () => number
  retry?: (run: () => unknown, ms: number) => void
  /** Artwork travels through Storage, not the song doc. Omitted in tests that do not care. */
  covers?: CoverSyncDeps
}

/**
 * The engine only sequences artwork; where the image is cached on this device and
 * how it reaches the account's bucket are supplied by the caller.
 */
export interface CoverSyncDeps {
  read: (id: string) => Promise<Blob | null>
  write: (id: string, blob: Blob) => Promise<void>
  upload: (client: SupabaseClient, song: Song, blob: Blob) => Promise<void>
  download: (client: SupabaseClient, song: Song) => Promise<Blob | null>
  /** Every image in the bucket, for finding the ones no song points at. */
  list?: (client: SupabaseClient) => Promise<string[]>
  /** Deletes images by `<song id>/<cover id>`. */
  remove?: (client: SupabaseClient, paths: string[]) => Promise<void>
}

export interface SyncEngine {
  sync: (mode: SyncMode) => Promise<void>
  /** Full read from the top: for rows that appeared without being newer (a shared song). */
  refresh: () => Promise<void>
  reset: () => void
  /** True once a full pass has read the cloud; a push before that could clobber it. */
  isReady: () => boolean
}

export function messageOf(error: unknown, fallback: string): string {
  if (typeof error === 'string' && error) return error
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message: unknown }).message
    if (typeof message === 'string' && message) return message
  }
  return fallback
}

/** Cloud prefs folded into app state, keeping whatever the doc leaves out. */
export function prefsPatch(current: AppState, doc: Partial<PrefsDoc>): Partial<AppState> {
  return {
    settings: { ...current.settings, ...(doc.settings ?? {}) },
    folders: doc.folders?.length ? doc.folders : current.folders,
    removedFolders: doc.removedFolders ?? current.removedFolders,
    vault: Array.isArray(doc.vault) ? doc.vault : current.vault,
    lexicon:
      doc.lexicon && typeof doc.lexicon === 'object' ? doc.lexicon : current.lexicon,
    lexiconAt: doc.lexiconAt ?? current.lexiconAt,
    removedVault: doc.removedVault ?? current.removedVault,
    removedLexicon: doc.removedLexicon ?? current.removedLexicon,
  }
}

class RejectedPush extends Error {
  readonly song: Song
  constructor(song: Song) {
    super(`push_song rejected ${song.id}`)
    this.song = song
  }
}

/**
 * Mirrors the local library into Postgres and back, with no React in sight so the
 * sequencing can be tested against a fake client.
 *
 * Rules the tests pin down:
 *   * nothing here deletes a cloud row — pruges travel as tombstones in the doc;
 *   * a push never runs before a full pass has read the cloud;
 *   * a push the server refuses is retried a few times, then reported instead of
 *     being retried forever behind a "Synced" label.
 */
export function createSyncEngine(deps: SyncDeps): SyncEngine {
  /** Revision + updatedAt of the cloud copy this device last saw. */
  const mirror = new Map<string, { revision: number; updatedAt: number }>()
  const prefsMirror: { current: { json: string; updatedAt: string } | null } = { current: null }
  /** High-water mark for incremental pulls: only newer rows are read again. */
  let since: string | null = null
  let ready = false
  let running = false
  let again = false
  let retries = 0
  /** Cover objects known to be in Storage, keyed `songId/coverId`. */
  const artKnown = new Set<string>()
  /** Covers whose upload or download failed and when, so no poll asks again at once. */
  const artDeferred = new Map<string, number>()
  /** Images already cleared, so a tombstone is not sent again on every pass. */
  const artRemoved = new Set<string>()
  /** Deletes that failed and when, so a refusal is not retried straight away. */
  const artDeleteDeferred = new Map<string, number>()
  /** When the bucket was last listed for images no song points at. */
  let sweptAt = 0

  const now = deps.now ?? (() => Date.now())
  const retry =
    deps.retry ??
    ((run: () => void, ms: number) => {
      window.setTimeout(run, ms)
    })
  const isOnline = deps.online ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false)

  const reset = () => {
    mirror.clear()
    prefsMirror.current = null
    since = null
    ready = false
    running = false
    again = false
    retries = 0
    artKnown.clear()
    artDeferred.clear()
    artRemoved.clear()
    artDeleteDeferred.clear()
    sweptAt = 0
  }

  async function pushSong(supabase: SupabaseClient, song: Song): Promise<boolean> {
    const known = mirror.get(song.id)
    const { data, error } = await supabase.rpc('push_song', {
      p_doc: song,
      p_expected: known ? known.revision : null,
    })
    if (error) throw error
    const row = (Array.isArray(data) ? data[0] : data) as { revision: number } | null
    // No row back means someone else moved this song on: pull before writing.
    if (!row) return false
    mirror.set(song.id, { revision: Number(row.revision), updatedAt: songTime(song) })
    return true
  }

  async function pushPrefs(supabase: SupabaseClient, prefs: PrefsDoc) {
    const userId = deps.getUserId()
    if (!userId) return
    const { data, error } = await supabase
      .from('user_prefs')
      .upsert({ user_id: userId, doc: prefs }, { onConflict: 'user_id' })
      .select('updated_at')
      .maybeSingle()
    if (error) throw error
    const updatedAt =
      (data as { updated_at?: string } | null)?.updated_at ?? new Date(now()).toISOString()
    prefsMirror.current = { json: JSON.stringify(prefs), updatedAt }
  }

  async function readRemote(supabase: SupabaseClient) {
    const columns = 'id, revision, doc, updated_at'
    const songsQuery = supabase.from('songs').select(columns)
    // After the first pass only rows that moved since are worth downloading.
    const songs = since ? await songsQuery.gt('updated_at', since) : await songsQuery
    const prefs = await supabase.from('user_prefs').select('doc, updated_at').maybeSingle()
    if (songs.error) throw songs.error
    if (prefs.error) throw prefs.error

    const rows = ((songs.data ?? []) as unknown[]).filter(isSongRow) as RemoteSong[]
    const prefsRow = prefs.data as RemotePrefs | null

    let latest = 0
    for (const row of rows) latest = Math.max(latest, Date.parse(row.updated_at) || 0)
    if (prefsRow?.updated_at) latest = Math.max(latest, Date.parse(prefsRow.updated_at) || 0)
    if (latest) since = new Date(latest - PULL_OVERLAP_MS).toISOString()

    return { rows, prefs: prefsRow }
  }

  /**
   * `undefined` means this pass has not read the cloud and only sends local
   * changes. Lists (vault, lexicon, folders) always merge; settings are the one
   * last-write-wins field, so the cloud only wins when it is the side that moved.
   */
  async function syncPrefs(supabase: SupabaseClient, remotePrefs: RemotePrefs | null | undefined) {
    const local = prefsFromState(deps.getState())
    const localJson = JSON.stringify(local)

    if (remotePrefs === undefined) {
      if (prefsMirror.current?.json !== localJson) await pushPrefs(supabase, local)
      return
    }
    if (!remotePrefs) {
      await pushPrefs(supabase, local)
      return
    }

    const remoteDoc = remotePrefs.doc ?? {}
    const remoteJson = JSON.stringify(remoteDoc)
    const localMoved = prefsMirror.current ? localJson !== prefsMirror.current.json : false
    const cloudMoved = remotePrefs.updated_at !== prefsMirror.current?.updatedAt
    const cloudWins = cloudMoved && !localMoved
    const merged = mergePrefs(local, cloudWins ? remoteDoc : { ...remoteDoc, settings: undefined })
    const mergedJson = JSON.stringify(merged)

    if (mergedJson !== localJson) deps.apply(prefsPatch(deps.getState(), merged))
    if (mergedJson !== remoteJson) await pushPrefs(supabase, merged)
    else prefsMirror.current = { json: remoteJson, updatedAt: remotePrefs.updated_at }
  }

  /**
   * Copies each cover once, in whichever direction this device is missing it: a
   * local image the account has not seen goes up, and art that lives only in the
   * account comes down into IndexedDB. Artwork is best-effort — a viewer cannot
   * write, and a song may not have reached the cloud yet — so a failure here is
   * retried later instead of failing the lyrics sync.
   */
  async function syncArt(
    supabase: SupabaseClient,
    library: Song[],
    pull: boolean,
  ): Promise<string | null> {
    const covers = deps.covers
    if (!covers) return null
    let setupMissing = false

    for (const song of library) {
      const cover = song.cover
      if (!cover || song.deletedAt || song.purgedAt) continue
      const key = `${song.id}/${cover.id}`
      const retryAt = artDeferred.get(key)
      if (retryAt !== undefined && now() < retryAt) continue
      const local = await covers.read(cover.id).catch(() => null)

      if (local) {
        if (artKnown.has(key)) continue
        try {
          await covers.upload(supabase, song, local)
          artKnown.add(key)
          artDeferred.delete(key)
        } catch (error) {
          artDeferred.set(key, now() + ART_RETRY_MS)
          if (isMissingBucket(error)) setupMissing = true
        }
        continue
      }

      if (!pull) continue
      try {
        const blob = await covers.download(supabase, song)
        if (!blob) {
          // Not uploaded yet, or never will be: try again shortly either way.
          artDeferred.set(key, now() + ART_MISS_RETRY_MS)
          continue
        }
        await covers.write(cover.id, blob)
        artKnown.add(key)
        artDeferred.delete(key)
      } catch (error) {
        artDeferred.set(key, now() + ART_RETRY_MS)
        if (isMissingBucket(error)) setupMissing = true
      }
    }

    await sweepArt(supabase, library, pull)

    return setupMissing ? ART_SETUP_MESSAGE : null
  }

  /**
   * Deletes images no song points at any more: the art of a purged song, and the
   * picture a replaced cover left behind. A purge tombstone carries the cover id,
   * so its image needs no listing; a replaced one is only visible by looking in
   * the bucket. Either way only images of songs this device knows are touched — a
   * folder whose song has not been pulled yet may belong to a collaborator, and a
   * sweep must never delete that.
   */
  async function sweepArt(supabase: SupabaseClient, library: Song[], pull: boolean) {
    const covers = deps.covers
    if (!covers?.list || !covers.remove) return

    const live = new Set<string>()
    const known = new Set<string>()
    const stale: string[] = []

    for (const song of library) {
      known.add(song.id)
      if (!song.cover) continue
      const path = coverPath(song.id, song.cover.id)
      // Trash is restorable, so only a purge means the picture is done with.
      if (song.purgedAt) stale.push(path)
      else live.add(path)
    }

    if (pull && now() - sweptAt >= ART_SWEEP_MS) {
      sweptAt = now()
      // A listing that fails is not worth failing a sync over: try next sweep.
      const listed = await covers.list(supabase).catch(() => null)
      if (listed) {
        for (const path of listed) {
          if (!isCoverPath(path)) continue
          if (!known.has(path.slice(0, path.indexOf('/')))) continue
          if (!live.has(path)) stale.push(path)
        }
      }
    }

    const due = [...new Set(stale)].filter((path) => {
      if (artRemoved.has(path)) return false
      const at = artDeleteDeferred.get(path)
      return at === undefined || now() >= at
    })
    if (!due.length) return

    try {
      await covers.remove(supabase, due)
      for (const path of due) {
        artRemoved.add(path)
        artDeleteDeferred.delete(path)
        artDeferred.delete(path)
        artKnown.delete(path)
      }
    } catch {
      // A viewer cannot clear a shared song's art, and a flaky network should not
      // fail the lyrics sync: try again later, quietly.
      for (const path of due) artDeleteDeferred.set(path, now() + ART_RETRY_MS)
    }
  }

  const sync = async (mode: SyncMode) => {
    const supabase = deps.getClient()
    const songs = deps.getState().songs
    if (!supabase || !deps.getUserId() || !deps.isSignedIn()) return
    if (mode === 'push' && !ready) return
    if (running) {
      again = true
      return
    }

    let toPush: Song[] = []
    let library = songs

    if (mode === 'push') {
      toPush = songs.filter((song) => {
        const known = mirror.get(song.id)
        return !known || songTime(song) > known.updatedAt
      })
      const prefsDirty =
        prefsMirror.current?.json !== JSON.stringify(prefsFromState(deps.getState()))
      // Typing that is already mirrored costs nothing and shows nothing.
      if (!toPush.length && !prefsDirty) return
    }

    running = true
    deps.onStatus('syncing')
    let rejected: Song | null = null

    try {
      let remotePrefs: RemotePrefs | null | undefined

      if (mode === 'full') {
        const remote = await readRemote(supabase)
        const plan = mergeSongs(songs, remote.rows)
        library = plan.songs
        // Fold what the cloud has into the mirror. Later passes read incrementally,
        // so entries for untouched rows must survive this loop.
        for (const row of remote.rows) {
          mirror.set(row.doc.id, {
            revision: Number(row.revision),
            updatedAt: songTime(row.doc),
          })
        }
        ready = true
        if (plan.pulled.length) deps.apply({ songs: plan.songs })
        // An incremental read cannot see unchanged rows, so `plan.push` contains
        // most of the library. Only send what actually moved since we last saw it.
        toPush = plan.push.filter((song) => {
          const known = mirror.get(song.id)
          return !known || songTime(song) > known.updatedAt
        })
        remotePrefs = remote.prefs
      }

      for (const song of toPush) {
        if (await pushSong(supabase, song)) continue
        throw new RejectedPush(song)
      }

      // After the songs, so a new row exists before its art is written under it.
      const artProblem = await syncArt(supabase, library, mode === 'full')

      await syncPrefs(supabase, remotePrefs)

      retries = 0
      deps.onStatus('synced')
      deps.onError(null)
      // Lyrics synced, so the status stays "synced"; the sync sheet still names
      // the one thing that will not move until the project has its bucket.
      if (artProblem) deps.onError(artProblem)
      deps.onSynced(now())
    } catch (err) {
      if (err instanceof RejectedPush) {
        rejected = err.song
        // Another device moved it. The next pass reads first and tries again, but
        // only a few times: a write the server keeps refusing is a real problem.
        if (retries >= MAX_RETRIES) {
          deps.onError(
            `Couldn’t save “${err.song.title}” to your account. It is still safe on this device.`,
          )
          deps.onStatus(isOnline() ? 'error' : 'offline')
        } else {
          again = true
        }
      } else {
        deps.onError(messageOf(err, OFFLINE_MESSAGE))
        deps.onStatus(isOnline() ? 'error' : 'offline')
        again = false
      }
    } finally {
      running = false
      if (again) {
        again = false
        retries += 1
        if (retries <= MAX_RETRIES) {
          retry(() => sync('full'), RETRY_MS)
        } else if (rejected) {
          deps.onError(
            `Couldn’t save “${rejected.title}” to your account. It is still safe on this device.`,
          )
          deps.onStatus(isOnline() ? 'error' : 'offline')
        }
      }
    }
  }

  /**
   * Drops the incremental high-water mark and reads everything. An invite can add
   * a row older than this device's last sync, which the incremental read skips.
   */
  const refresh = async () => {
    since = null
    await sync('full')
  }

  return { sync, refresh, reset, isReady: () => ready }
}
