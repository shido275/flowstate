import type { SupabaseClient } from '@supabase/supabase-js'
import { DEFAULT_COVER_TYPE, type CoverArt } from '../../types'

/**
 * Private bucket created by supabase/migrations/0005_cover_art.sql. Images are
 * kept out of the song doc: a doc is pushed after every edit, and carrying the
 * JPEG in it would re-upload the picture on each keystroke.
 */
export const COVER_BUCKET = 'covers'

/**
 * `<song id>/<cover id>` puts the song in the object's path, which is what the
 * bucket's policies read to decide whether this account may see the image or
 * replace it. A new id per picked image also keeps two devices from overwriting
 * each other's art while their song docs settle on one of them.
 */
export const coverPath = (songId: string, coverId: string): string => `${songId}/${coverId}`

function messageOf(error: unknown): string {
  return error && typeof error === 'object' && 'message' in error
    ? String((error as { message: unknown }).message)
    : ''
}

function statusOf(error: unknown): number | null {
  if (!error || typeof error !== 'object') return null
  const code =
    (error as { statusCode?: unknown }).statusCode ?? (error as { status?: unknown }).status
  const status = Number(code)
  return Number.isFinite(status) ? status : null
}

/**
 * Storage hides objects the policies do not allow, and answers a missing one with
 * 400 or 404 depending on the version, so both mean "this device has no art to
 * show" rather than a sync failure.
 */
export function isMissingCover(error: unknown): boolean {
  const status = statusOf(error)
  if (status === 400 || status === 404) return true
  return /not found/i.test(messageOf(error))
}

/**
 * Storage answers a missing bucket much like a missing object, but the two mean
 * opposite things: an object that is not there yet will arrive when the other
 * device syncs, while a bucket that does not exist makes every upload fail
 * forever. Callers check this first so the app can say which one it is.
 */
export function isMissingBucket(error: unknown): boolean {
  return /bucket not found/i.test(messageOf(error))
}

/** The blob's own type is the truth; an old doc's declared type is only a fallback. */
function imageType(cover: CoverArt, blob: Blob): string {
  for (const type of [blob.type, cover.type]) {
    if (type && /^image\/[a-z0-9.+-]+$/i.test(type)) return type
  }
  return DEFAULT_COVER_TYPE
}

/** Copies this device's image to the account's bucket. Permission errors throw. */
export async function uploadCover(
  client: SupabaseClient,
  songId: string,
  cover: CoverArt,
  blob: Blob,
): Promise<void> {
  const { error } = await client.storage.from(COVER_BUCKET).upload(coverPath(songId, cover.id), blob, {
    contentType: imageType(cover, blob),
    cacheControl: '31536000',
    upsert: true,
  })
  if (error) throw error
}

/** The image the account holds for a cover, or null when it was never uploaded. */
export async function downloadCover(
  client: SupabaseClient,
  songId: string,
  cover: CoverArt,
): Promise<Blob | null> {
  const { data, error } = await client.storage
    .from(COVER_BUCKET)
    .download(coverPath(songId, cover.id))
  if (error) {
    if (isMissingCover(error)) return null
    throw error
  }
  return data ?? null
}
