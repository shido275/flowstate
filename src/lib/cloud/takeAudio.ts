import { putTakeBlob } from '../storage'
import { cloudConfigured, loadSupabase } from './client'
import { downloadTakeAudio } from './takes'

/**
 * A take's audio that lives only in the account: fetched the moment someone
 * presses play, then cached beside the local takes so the next play is instant.
 *
 * Nothing here is fatal. Signed out, offline, no bucket, or a take that was never
 * uploaded all answer null, and the player says what it can see.
 */
export async function fetchTakeAudio(songId: string, takeId: string): Promise<Blob | null> {
  if (!cloudConfigured) return null
  const client = await loadSupabase().catch(() => null)
  if (!client) return null
  const { data } = await client.auth.getSession()
  if (!data.session) return null
  try {
    const blob = await downloadTakeAudio(client, songId, takeId)
    if (!blob) return null
    // A cache write that fails still leaves a playable blob in hand.
    await putTakeBlob(takeId, blob).catch(() => undefined)
    return blob
  } catch {
    return null
  }
}
