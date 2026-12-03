import type { SupabaseClient } from '@supabase/supabase-js'
import type { AppState, Song } from '../../types'
import { beatPath, isBeatPath } from './beats'
import { coverPath, isCoverPath, isMissingBucket } from './covers'
import { isTakePath, takePath } from './takes'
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
/** How long a file that failed to move waits before it is tried again. */
const BLOB_RETRY_MS = 60_000
/**
 * A file is uploaded just after its song, so the other device can see the new
 * cover or take id before the bytes are there. That is a few seconds, not a
 * failure: retry soon, where a real error waits the full minute.
 */
const BLOB_MISS_RETRY_MS = 10_000
/**
 * Finding a file that nothing points at means listing the bucket, so a full pass
 * does that now and then instead of on every 45-second poll.
 */
const BLOB_SWEEP_MS = 10 * 60_000
/**
 * A project without the bucket fails every single file, which used to look
 * exactly like art that simply had not arrived yet.
 */
const ART_SETUP_MESSAGE =
  'Cover art cannot sync until the “covers” bucket exists. Apply supabase/migrations/0005_cover_art.sql to the project, then sync again.'
const TAKE_SETUP_MESSAGE =
  'Take audio cannot sync until the “takes” bucket exists. Apply supabase/migrations/0006_take_audio.sql to the project, then sync again.'
const BEAT_SETUP_MESSAGE =
  'Beat audio cannot sync until the “beats” bucket exists. Apply supabase/migrations/0019_beat_audio.sql to the project, then sync again.'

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
  /** A take's audio travels the same way. Also omitted in tests that do not care. */
  takes?: TakeSyncDeps
  /** A beat chosen as a file travels too, in its own bucket. */
  beats?: BeatSyncDeps
}

/**
 * The engine only sequences files; where one is cached on this device and how it
 * reaches the account's bucket are supplied by the caller. Covers and takes use
 * the same shape, one bucket each.
 */
export interface FileSyncDeps {
  read: (id: string) => Promise<Blob | null>
  write: (id: string, blob: Blob) => Promise<void>
  upload: (client: SupabaseClient, song: Song, id: string, blob: Blob) => Promise<void>
  download: (client: SupabaseClient, song: Song, id: string) => Promise<Blob | null>
  /** Every file in the bucket, for finding the ones no song points at. */
  list?: (client: SupabaseClient) => Promise<string[]>
  /** Deletes files by `<song id>/<file id>`. */
  remove?: (client: SupabaseClient, paths: string[]) => Promise<void>
  /**
   * A file already in the bucket from an earlier visit. Audio is large enough
   * that sending it again on every page load would be a real cost, so the take
   * side remembers this between sessions; a cover is cheap enough not to.
   */
  isKnown?: (id: string) => boolean
  /**
   * Records that the account holds this file — because it was just uploaded, or
   * just downloaded from there — so a later visit does not send it back up.
   */
  remember?: (id: string) => void
  /**
   * The upload lifecycle, so a take list can say "Sending…" while it happens and
   * name the reason afterwards. `blocked` is asked before every attempt: a take
   * parked after repeated failures is skipped until its retry is requested.
   */
  begin?: (id: string) => void
  end?: (id: string) => void
  fail?: (id: string, error: unknown) => void
  blocked?: (id: string) => boolean
}

export type CoverSyncDeps = FileSyncDeps
export type TakeSyncDeps = FileSyncDeps
export type BeatSyncDeps = FileSyncDeps

/** One bucket's worth of song files, and which of a song's files belong in it. */
interface FileGroup {
  deps: FileSyncDeps
  state: FileState
  /** Files this song keeps in the bucket. */
  files: (song: Song) => string[]
  /** A trashed or purged song's files are not copied now. */
  active: (song: Song) => boolean
  path: (songId: string, id: string) => string
  isPath: (path: string) => boolean
  /** Whether a file that only the account holds is fetched during a sync pass. */
  pull: boolean
  /** What to say when the bucket itself does not exist. */
  setupMessage: string
}

/** What one bucket has learned during this session. */
interface FileState {
  /** Paths known to be in the bucket. */
  known: Set<string>
  /** Files whose upload or download failed and when, so no poll asks again at once. */
  deferred: Map<string, number>
  /** Files already cleared, so a removal is not sent again on every pass. */
  removed: Set<string>
  /** Deletes that failed and when, so a refusal is not retried straight away. */
  deleteDeferred: Map<string, number>
  /** When this bucket was last listed for files no song points at. */
  sweptAt: number
}

function fileState(): FileState {
  return { known: new Set(), deferred: new Map(), removed: new Set(), deleteDeferred: new Map(), sweptAt: 0 }
}

function resetFileState(state: FileState): void {
  state.known.clear()
  state.deferred.clear()
  state.removed.clear()
  state.deleteDeferred.clear()
  state.sweptAt = 0
}

export interface SyncEngine {
  sync: (mode: SyncMode) => Promise<void>
  /** Full read from the top: for rows that appeared without being newer (a shared song). */
  refresh: () => Promise<void>
  reset: () => void
  /** Clears one file's backoff, so a retry from the UI is tried on the next pass. */
  retryFile: (id: string) => void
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
 *     being retried forever behind a "Synced" label;
 *   * cover art and take audio are best-effort: a file that cannot move leaves
 *     the lyrics synced and is tried again later.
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

  const artState = fileState()
  const takeState = fileState()
  const beatState = fileState()

  const now = deps.now ?? (() => Date.now())
  const retry =
    deps.retry ??
    ((run: () => void, ms: number) => {
      window.setTimeout(run, ms)
    })
  const isOnline = deps.online ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false)

  const coverGroup: FileGroup | null = deps.covers
    ? {
        deps: deps.covers,
        state: artState,
        files: (song) => (song.cover ? [song.cover.id] : []),
        active: (song) => !song.deletedAt && !song.purgedAt,
        path: coverPath,
        isPath: isCoverPath,
        pull: true,
        setupMessage: ART_SETUP_MESSAGE,
      }
    : null

  const takeGroup: FileGroup | null = deps.takes
    ? {
        deps: deps.takes,
        state: takeState,
        // A per-bar take is audio just like a full pass, and lives under the same
        // song in the same bucket, so it travels and gets cleared with the song.
        files: (song) => [
          ...(song.takes ?? []).map((take) => take.id),
          ...song.sections.flatMap((section) =>
            section.lines.flatMap((line) => (line.takes ?? []).map((take) => take.id)),
          ),
        ],
        active: (song) => !song.deletedAt && !song.purgedAt,
        path: takePath,
        isPath: isTakePath,
        // Audio is fetched when someone presses play, not while syncing lyrics.
        pull: false,
        setupMessage: TAKE_SETUP_MESSAGE,
      }
    : null

  const beatGroup: FileGroup | null = deps.beats
    ? {
        deps: deps.beats,
        state: beatState,
        // A beat is one file the song points at, and only when it was chosen as
        // audio rather than linked from a marketplace or video site.
        files: (song) =>
          song.beat?.provider === 'file' && song.beat.file ? [song.beat.file.id] : [],
        active: (song) => !song.deletedAt && !song.purgedAt,
        path: beatPath,
        isPath: isBeatPath,
        // Unlike a take, the beat is what the record plays against and what the
        // lyrics are timed to, so every device wants it before the first tap.
        // A beat picked on another device comes down with the next pass instead
        // of waiting for play, which leaves the song playable offline.
        pull: true,
        setupMessage: BEAT_SETUP_MESSAGE,
      }
    : null

  const reset = () => {
    mirror.clear()
    prefsMirror.current = null
    since = null
    ready = false
    running = false
    again = false
    retries = 0
    resetFileState(artState)
    resetFileState(takeState)
    resetFileState(beatState)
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
   * Copies each file once, in whichever direction this device is missing it: a
   * local file the account has not seen goes up, and art that lives only in the
   * account comes down into IndexedDB. Files are best-effort — a viewer cannot
   * write, and a song may not have reached the cloud yet — so a failure here is
   * retried later instead of failing the lyrics sync.
   */
  async function syncFiles(
    supabase: SupabaseClient,
    group: FileGroup,
    library: Song[],
    pull: boolean,
  ): Promise<string | null> {
    const files = group.deps
    const state = group.state
    let setupMissing = false

    for (const song of library) {
      if (!group.active(song)) continue
      for (const id of group.files(song)) {
        const key = group.path(song.id, id)
        const retryAt = state.deferred.get(key)
        if (retryAt !== undefined && now() < retryAt) continue
        const local = await files.read(id).catch(() => null)

        if (local) {
          // A parked take is not re-sent on every pass; the booth's Retry clears
          // the park and calls retryFile, which clears the backoff with it.
          if (files.blocked?.(id)) continue
          if (state.known.has(key) || files.isKnown?.(id)) {
            state.known.add(key)
            continue
          }
          files.begin?.(id)
          try {
            await files.upload(supabase, song, id, local)
            state.known.add(key)
            files.remember?.(id)
            state.deferred.delete(key)
          } catch (error) {
            state.deferred.set(key, now() + BLOB_RETRY_MS)
            if (isMissingBucket(error)) setupMissing = true
            files.fail?.(id, error)
          } finally {
            files.end?.(id)
          }
          continue
        }

        // Takes are left alone: their audio is long, and playing it is when it is
        // worth the bandwidth. Art and beats are what a song opens with, so they
        // come down with it.
        if (!pull || !group.pull) continue
        try {
          const blob = await files.download(supabase, song, id)
          if (!blob) {
            // Not uploaded yet, or never will be: try again shortly either way.
            state.deferred.set(key, now() + BLOB_MISS_RETRY_MS)
            continue
          }
          await files.write(id, blob)
          // The account has this file, so a device that arrived at it this way
          // must not send it back up on its next visit. Only a group that pulls
          // gets here — art and beats today; a take stays `pull: false`, and the
          // play-time download marks it in takeAudio.ts instead.
          files.remember?.(id)
          state.known.add(key)
          state.deferred.delete(key)
        } catch (error) {
          state.deferred.set(key, now() + BLOB_RETRY_MS)
          if (isMissingBucket(error)) setupMissing = true
        }
      }
    }

    await sweepFiles(supabase, group, library, pull)

    return setupMissing ? group.setupMessage : null
  }

  /**
   * Deletes files no song points at any more: the art or audio of a purged song,
   * and the file a removed cover or take left behind. A purge tombstone carries
   * the ids, so its files need no listing; a removed one is only visible by
   * looking in the bucket. Either way only files of songs this device knows are
   * touched — a folder whose song has not been pulled yet may belong to a
   * collaborator, and a sweep must never delete that.
   */
  async function sweepFiles(supabase: SupabaseClient, group: FileGroup, library: Song[], pull: boolean) {
    const files = group.deps
    const state = group.state
    if (!files.list || !files.remove) return

    const live = new Set<string>()
    const known = new Set<string>()
    const stale: string[] = []

    for (const song of library) {
      known.add(song.id)
      const paths = group.files(song).map((id) => group.path(song.id, id))
      // Trash is restorable, so only a purge means the files are done with.
      if (song.purgedAt) stale.push(...paths)
      else for (const path of paths) live.add(path)
    }

    if (pull && now() - state.sweptAt >= BLOB_SWEEP_MS) {
      state.sweptAt = now()
      // A listing that fails is not worth failing a sync over: try next sweep.
      const listed = await files.list(supabase).catch(() => null)
      if (listed) {
        for (const path of listed) {
          if (!group.isPath(path)) continue
          if (!known.has(path.slice(0, path.indexOf('/')))) continue
          if (!live.has(path)) stale.push(path)
        }
      }
    }

    const due = [...new Set(stale)].filter((path) => {
      if (state.removed.has(path)) return false
      const at = state.deleteDeferred.get(path)
      return at === undefined || now() >= at
    })
    if (!due.length) return

    try {
      await files.remove(supabase, due)
      for (const path of due) {
        state.removed.add(path)
        state.deleteDeferred.delete(path)
        state.deferred.delete(path)
        state.known.delete(path)
      }
    } catch {
      // A viewer cannot clear a shared song's files, and a flaky network should
      // not fail the lyrics sync: try again later, quietly.
      for (const path of due) state.deleteDeferred.set(path, now() + BLOB_RETRY_MS)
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

      // After the songs, so a new row exists before its files are written under it.
      const problems: string[] = []
      for (const group of [coverGroup, takeGroup, beatGroup]) {
        if (!group) continue
        const problem = await syncFiles(supabase, group, library, mode === 'full')
        if (problem) problems.push(problem)
      }

      await syncPrefs(supabase, remotePrefs)

      retries = 0
      deps.onStatus('synced')
      deps.onError(null)
      // Lyrics synced, so the status stays "synced"; the sync sheet still names
      // the one thing that will not move until the project has its bucket.
      if (problems.length) deps.onError(problems.join(' '))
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

  /**
   * A failed take is both parked and inside the one-minute backoff; a manual
   * retry has to clear the backoff too, or the next pass would skip it anyway.
   */
  const retryFile = (id: string) => {
    const suffix = `/${id}`
    for (const state of [artState, takeState, beatState]) {
      for (const key of [...state.deferred.keys()]) {
        if (key.endsWith(suffix)) state.deferred.delete(key)
      }
    }
  }

  return { sync, refresh, reset, retryFile, isReady: () => ready }
}
