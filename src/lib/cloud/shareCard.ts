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
 * The card is not deleted from here: `unpublish_song` removes it in the same
 * transaction as the page, so a takedown cannot half-finish on a dying client.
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
    // A retired page must stop serving its lyrics promptly, so the card is
    // cached for a minute — long enough for a chat client's fetch, short enough
    // that a takedown is felt.
    cacheControl: '60',
    upsert: true,
  })
  if (error) throw error
  return path
}
