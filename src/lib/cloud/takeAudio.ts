import {
  clearCloudErased,
  markTakeDownloaded,
  markTakeUploaded,
  putTakeBlob,
} from '../storage'
import { cloudConfigured, loadSupabase } from './client'
import { downloadTakeAudio, listSongTakeIds } from './takes'

/**
 * The take ids the account actually holds for a song, or null when it cannot be
 * asked: signed out, offline, or no bucket. A folder listing returns names and
 * sizes, not audio, so the badges can check the account each time a list opens.
 */
export async function accountTakeIds(songId: string): Promise<Set<string> | null> {
  if (!cloudConfigured) return null
  const client = await loadSupabase().catch(() => null)
  if (!client) return null
  const { data } = await client.auth.getSession()
  if (!data.session) return null
  try {
    const ids = await listSongTakeIds(client, songId)
    // Audio in the account means the erased marker has been overtaken.
    if (ids.size) clearCloudErased()
    return ids
  } catch {
    return null
  }
}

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
    // The account demonstrably holds this audio, so a local copy is not something
    // to send back: without this mark the next sync would re-upload it, and a
    // viewer of a shared song would see that refused as a failed send.
    markTakeUploaded(takeId)
    // Remembering where this copy came from is what lets Settings offer it back
    // later without ever offering a recording that exists only here.
    markTakeDownloaded(takeId)
    return blob
  } catch {
    return null
  }
}
