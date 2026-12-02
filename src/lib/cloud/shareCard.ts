import type { SupabaseClient } from '@supabase/supabase-js'
import type { Song } from '../../types'
import { renderShareCard } from '../export'
import { SHARE_CARD_BUCKET, shareCardPath } from '../../../supabase/functions/_shared/publicMeta'

/**
 * The link preview card for a published song.
 *
 * No crawler can run this app's canvas, so the card is drawn where the lyrics
 * are — at the 1200×630 an unfurl shows, not the export sheet's square, whose
 * title and lower lyrics a 1.91:1 crop removes — and sent to a public bucket at
 * `<slug>.png`. The `song-page` function points `og:image` at that address, and
 * keeps the site-wide card for a song whose device never managed to draw one.
 */

export async function uploadShareCard(
  client: SupabaseClient,
  slug: string,
  song: Song,
): Promise<string> {
  const blob = await renderShareCard(song)
  const path = shareCardPath(slug)
  const { error } = await client.storage.from(SHARE_CARD_BUCKET).upload(path, blob, {
    contentType: 'image/png',
    // A slug is minted once, so the card behind it rarely changes; an hour is
    // long enough for a busy chat and short enough to see a republish.
    cacheControl: '3600',
    upsert: true,
  })
  if (error) throw error
  return path
}

/**
 * Taking a page down takes its card with it.
 *
 * Called before the publication row is deleted, because the bucket's policy
 * proves the right to delete through that row: a card left behind would keep
 * serving the lyrics from a link that no longer opens.
 */
export async function removeShareCard(client: SupabaseClient, slug: string): Promise<void> {
  const { error } = await client.storage.from(SHARE_CARD_BUCKET).remove([shareCardPath(slug)])
  if (error) throw error
}
