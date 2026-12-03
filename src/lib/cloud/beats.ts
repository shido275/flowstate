import type { SupabaseClient } from '@supabase/supabase-js'
import { isMissingBucket, isMissingFile } from './covers'

/**
 * Private bucket created by supabase/migrations/0019_beat_audio.sql. A beat that
 * was chosen as a file lives at `<song id>/<beat id>`, so the bucket's policies
 * can reuse the membership helpers on the first path segment: whoever may read
 * the song may hear its beat, and only an owner or editor may add or replace one.
 *
 * The song doc carries the file's name, type and id; only the audio itself goes
 * through Storage, and only once per device. A device without the file brings it
 * down on its next sync pass, so the song plays offline without the first tap
 * paying for the download.
 */
export const BEATS_BUCKET = 'beats'

export const beatPath = (songId: string, beatId: string): string => `${songId}/${beatId}`

/** The only shape a beat in this bucket has: one folder per song, one file per beat. */
export const isBeatPath = (path: string): boolean => /^[^/]+\/[^/]+$/.test(path)

function messageOf(error: unknown): string {
  if (!error || typeof error !== 'object') return typeof error === 'string' ? error : ''
  const message = (error as { message?: unknown }).message
  return typeof message === 'string' ? message : ''
}

function statusOf(error: unknown): number | null {
  if (!error || typeof error !== 'object') return null
  const code =
    (error as { statusCode?: unknown }).statusCode ?? (error as { status?: unknown }).status
  const status = Number(code)
  return Number.isFinite(status) ? status : null
}

/** The bucket's cap from 0019_beat_audio.sql: a bigger file can never go up. */
const BEAT_SIZE_LIMIT = '40 MB'

export interface BeatUploadProblem {
  /** A clause the bar can read after "not sent — ". */
  reason: string
  /** True when waiting and trying again cannot change the answer. */
  permanent: boolean
}

/**
 * Why a beat upload failed, in words a writer can act on, and whether waiting
 * could ever help. Storage reports a missing bucket, an oversized file and a
 * policy refusal as ordinary errors, so reading them lives here beside the
 * bucket's own limits rather than in the bar.
 */
export function beatUploadProblem(error: unknown): BeatUploadProblem {
  const message = messageOf(error)
  const status = statusOf(error)
  if (isMissingBucket(error)) {
    return { reason: 'the “beats” bucket isn’t set up yet', permanent: true }
  }
  if (status === 413 || /too large|exceeded the maximum|payload too large/i.test(message)) {
    return { reason: `it is larger than the account’s ${BEAT_SIZE_LIMIT} limit`, permanent: true }
  }
  if (status === 403 || /row-level security|not allowed|unauthorized/i.test(message)) {
    return { reason: 'this account can’t add beats to the song', permanent: true }
  }
  if (/failed to fetch|network|load failed|timed out|timeout|aborted|offline/i.test(message)) {
    return { reason: 'the connection dropped', permanent: false }
  }
  return { reason: message || 'the upload didn’t finish', permanent: false }
}

/** The blob's own type is the truth; a picker sometimes hands over an empty one. */
function audioType(blob: Blob): string {
  return blob.type && /^audio\/[a-z0-9.+-]+$/i.test(blob.type) ? blob.type : 'audio/mpeg'
}

/** Copies this device's beat to the account's bucket. Permission errors throw. */
export async function uploadBeatAudio(
  client: SupabaseClient,
  songId: string,
  beatId: string,
  blob: Blob,
): Promise<void> {
  const { error } = await client.storage.from(BEATS_BUCKET).upload(beatPath(songId, beatId), blob, {
    contentType: audioType(blob),
    cacheControl: '31536000',
    upsert: true,
  })
  if (error) throw error
}

/**
 * The beat audio the account holds, or null when it was never uploaded. A viewer
 * of a shared song can read it; a signed-out browser never gets this far.
 */
export async function downloadBeatAudio(
  client: SupabaseClient,
  songId: string,
  beatId: string,
): Promise<Blob | null> {
  const { data, error } = await client.storage
    .from(BEATS_BUCKET)
    .download(beatPath(songId, beatId))
  if (error) {
    if (isMissingFile(error)) return null
    throw error
  }
  return data ?? null
}

/** One page of a listing, which is capped by the server when it is not asked for. */
const LIST_PAGE = 100
/** Storage takes a bounded number of objects per call, so deletes go in batches. */
const REMOVE_BATCH = 100

/** Names directly under a prefix, in a stable order, following every page. */
async function listNames(client: SupabaseClient, prefix: string): Promise<string[]> {
  const names: string[] = []
  for (let offset = 0; ; offset += LIST_PAGE) {
    const { data, error } = await client.storage.from(BEATS_BUCKET).list(prefix, {
      limit: LIST_PAGE,
      offset,
      sortBy: { column: 'name', order: 'asc' },
    })
    if (error) throw error
    const page = data ?? []
    for (const entry of page) {
      // Anything deeper is reported as its folder, whose own listing reads it.
      if (entry?.name && !entry.name.includes('/')) names.push(entry.name)
    }
    if (page.length < LIST_PAGE) return names
  }
}

/**
 * Every beat in the bucket, as `<song id>/<beat id>`. The read policy filters the
 * listing, so this only ever shows songs this account is a member of — and a song
 * that has not been pulled onto this device yet does not appear at all.
 */
export async function listBeatPaths(client: SupabaseClient): Promise<string[]> {
  const paths: string[] = []
  for (const folder of await listNames(client, '')) {
    for (const file of await listNames(client, folder)) paths.push(`${folder}/${file}`)
  }
  return paths
}

/** Clears beats by path. Removing one that is already gone is not an error. */
export async function removeBeats(client: SupabaseClient, paths: string[]): Promise<void> {
  for (let index = 0; index < paths.length; index += REMOVE_BATCH) {
    const { error } = await client.storage
      .from(BEATS_BUCKET)
      .remove(paths.slice(index, index + REMOVE_BATCH))
    if (error) throw error
  }
}
