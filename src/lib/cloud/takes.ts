import type { SupabaseClient } from '@supabase/supabase-js'
import { isMissingBucket, isMissingFile } from './covers'

/**
 * Private bucket created by supabase/migrations/0006_take_audio.sql. A take's
 * audio lives at `<song id>/<take id>`, so the bucket's policies can reuse the
 * membership helpers on the first path segment: whoever may read the song may
 * hear its takes, and only an owner or editor may add or replace one.
 *
 * The song doc carries the take's name, length and creation time; only the file
 * itself travels through Storage, so a take does not re-upload with every word.
 */
export const TAKES_BUCKET = 'takes'

export const takePath = (songId: string, takeId: string): string => `${songId}/${takeId}`

/** The only shape a take in this bucket has: one folder per song, one file per take. */
export const isTakePath = (path: string): boolean => /^[^/]+\/[^/]+$/.test(path)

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

/** The bucket's file cap from the migration: a bigger take can never go up. */
const TAKE_SIZE_LIMIT = '60 MB'

export interface TakeUploadProblem {
  /** A clause the booth can read after "Upload failed — ". */
  reason: string
  /** True when waiting and trying again cannot change the answer. */
  permanent: boolean
}

/**
 * Why an upload failed, in words a writer can act on, and whether waiting could
 * ever help. Storage reports a missing bucket, an oversized file and a policy
 * refusal as ordinary errors, so the reading of those lives here beside the
 * bucket's own limits rather than in the booth.
 */
export function takeUploadProblem(error: unknown): TakeUploadProblem {
  const message = messageOf(error)
  const status = statusOf(error)
  if (isMissingBucket(error)) {
    return { reason: 'the “takes” bucket isn’t set up yet', permanent: true }
  }
  if (status === 413 || /too large|exceeded the maximum|payload too large/i.test(message)) {
    return { reason: `it is larger than the account’s ${TAKE_SIZE_LIMIT} limit`, permanent: true }
  }
  if (status === 403 || /row-level security|not allowed|unauthorized/i.test(message)) {
    return { reason: 'this account can’t add takes to the song', permanent: true }
  }
  if (/failed to fetch|network|load failed|timed out|timeout|aborted|offline/i.test(message)) {
    return { reason: 'the connection dropped', permanent: false }
  }
  return { reason: message || 'the upload didn’t finish', permanent: false }
}

/** The blob's own type is the truth; a recorder sometimes hands over an empty one. */
function audioType(blob: Blob): string {
  return blob.type && /^audio\/[a-z0-9.+-]+$/i.test(blob.type) ? blob.type : 'audio/mpeg'
}

/** Copies this device's audio to the account's bucket. Permission errors throw. */
export async function uploadTakeAudio(
  client: SupabaseClient,
  songId: string,
  takeId: string,
  blob: Blob,
): Promise<void> {
  const { error } = await client.storage.from(TAKES_BUCKET).upload(takePath(songId, takeId), blob, {
    contentType: audioType(blob),
    cacheControl: '31536000',
    upsert: true,
  })
  if (error) throw error
}

/** The audio the account holds for a take, or null when it was never uploaded. */
export async function downloadTakeAudio(
  client: SupabaseClient,
  songId: string,
  takeId: string,
): Promise<Blob | null> {
  const { data, error } = await client.storage
    .from(TAKES_BUCKET)
    .download(takePath(songId, takeId))
  if (error) {
    if (isMissingFile(error)) return null
    throw error
  }
  return data ?? null
}

/** Storage takes a bounded number of objects per call, so deletes go in batches. */
const REMOVE_BATCH = 100
/** One page of a listing, which is capped by the server when it is not asked for. */
const LIST_PAGE = 100

/** Names directly under a prefix, in a stable order, following every page. */
async function listNames(client: SupabaseClient, prefix: string): Promise<string[]> {
  const names: string[] = []
  for (let offset = 0; ; offset += LIST_PAGE) {
    const { data, error } = await client.storage.from(TAKES_BUCKET).list(prefix, {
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
 * The take ids the account holds for one song. A folder listing reads names and
 * sizes, not audio, so it is cheap enough to ask whenever a take list opens —
 * which is how the badges check the account instead of inferring it.
 */
export async function listSongTakeIds(
  client: SupabaseClient,
  songId: string,
): Promise<Set<string>> {
  return new Set(await listNames(client, songId))
}

/**
 * Every take in the bucket, as `<song id>/<take id>`. The read policy filters the
 * listing, so this only ever shows songs this account is a member of — and a song
 * that has not been pulled onto this device yet does not appear at all.
 */
export async function listTakePaths(client: SupabaseClient): Promise<string[]> {
  const paths: string[] = []
  for (const folder of await listNames(client, '')) {
    for (const file of await listNames(client, folder)) paths.push(`${folder}/${file}`)
  }
  return paths
}

/** Clears audio by path. Removing one that is already gone is not an error. */
export async function removeTakes(client: SupabaseClient, paths: string[]): Promise<void> {
  for (let index = 0; index < paths.length; index += REMOVE_BATCH) {
    const { error } = await client.storage
      .from(TAKES_BUCKET)
      .remove(paths.slice(index, index + REMOVE_BATCH))
    if (error) throw error
  }
}
