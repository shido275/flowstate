import type { SupabaseClient } from '@supabase/supabase-js'
import { removeShareCard } from './shareCard'

export type ShareRole = 'editor' | 'viewer'

export interface SongMember {
  userId: string
  email: string
  role: 'owner' | ShareRole
}

export interface SongInvite {
  token: string
  role: ShareRole
  createdAt: string
  /** Null for links made since phase 5: they last until revoked. */
  expiresAt: string | null
}

function rows<T>(data: unknown): T[] {
  if (Array.isArray(data)) return data as T[]
  return data ? [data as T] : []
}

/**
 * The base of the deployed `song-page` Edge Function, and the only thing that
 * decides whether links carry per-song preview tags.
 *
 * `VITE_SUPABASE_URL` says where the database is, not that its functions are
 * deployed — inferring the preview address from it made every build hand out a
 * 404 until the function shipped. So the address is opt-in: set
 * `VITE_SONG_PAGE_URL` only once the function is live. A value that is not an
 * http(s) address is ignored rather than pasted into a link.
 */
export function previewBase(): string | null {
  const configured = (import.meta.env.VITE_SONG_PAGE_URL as string | undefined)?.trim()
  if (!configured || !/^https?:\/\//i.test(configured)) return null
  return configured.replace(/\/+$/, '')
}

/**
 * A link anybody with the URL can redeem once they are signed in. It points at
 * the Edge Function's invited page when this build was told the function is
 * live, so a paste names the song; the page then sends the reader to
 * `?invite=<token>`, which is what the app redeems. Otherwise it is that
 * address already, and the preview is the site's own.
 */
export function inviteUrl(token: string): string {
  const base = previewBase()
  if (base) return `${base}/invite/${encodeURIComponent(token)}`
  const url = new URL(window.location.href)
  url.hash = ''
  url.search = `?invite=${encodeURIComponent(token)}`
  return url.toString()
}

/**
 * A published song's preview page under the configured function base. Its path
 * is real, so a chat client can fetch it; a fragment never is.
 */
export function songPageUrl(base: string, slug: string): string {
  return `${base.replace(/\/+$/, '')}/${encodeURIComponent(slug)}`
}

/**
 * The shareable address for a published song: the preview page when this build
 * was told the function is live, and the in-app reader when it was not. Either
 * way the reader sees the same lyrics; only the link preview differs.
 */
export function publicUrl(slug: string): string {
  const base = previewBase()
  if (base) return songPageUrl(base, slug)
  const url = new URL(window.location.href)
  url.search = ''
  url.hash = `/s/${encodeURIComponent(slug)}`
  return url.toString()
}

export async function publishSong(client: SupabaseClient, songId: string): Promise<string> {
  const { data, error } = await client.rpc('publish_song', { p_song: songId })
  if (error) throw error
  if (typeof data !== 'string' || !data) throw new Error('The public page could not be shared.')
  return data
}

export async function unpublishSong(client: SupabaseClient, songId: string): Promise<boolean> {
  const { data, error } = await client.rpc('unpublish_song', { p_song: songId })
  if (error) throw error
  return Boolean(data)
}

export interface PublishedSong {
  songId: string
  slug: string
}

export interface TakeDownResult {
  /** The publication row is gone, so the link no longer opens. */
  retired: boolean
  /** The preview card was removed with it. */
  cardRemoved: boolean
}

/** Every live page this account can see, for the library's live markers. */
export async function publishedSongs(client: SupabaseClient): Promise<PublishedSong[]> {
  const { data, error } = await client.rpc('my_publications')
  if (error) throw error
  return rows<{ song_id: string; slug: string }>(data).map((row) => ({
    songId: row.song_id,
    slug: row.slug,
  }))
}

/**
 * Take a page down: its card first, while the publication row still authorizes
 * the delete, then the row itself. A card that cannot be removed does not block
 * the takedown — the page is what readers open — but it is reported so the
 * caller can say so.
 */
export async function takeDownSongPage(
  client: SupabaseClient,
  songId: string,
  slug: string,
): Promise<TakeDownResult> {
  let cardRemoved = true
  try {
    await removeShareCard(client, slug)
  } catch {
    cardRemoved = false
  }
  return { retired: await unpublishSong(client, songId), cardRemoved }
}

export interface PublishedPage {
  slug: string
  /** The frozen copy is behind the song, so the writer is offered an update. */
  stale: boolean
}

/**
 * Whether the song has a public page, and whether that page is still the copy
 * its writer froze. The account compares the stored copy with the song, so only
 * a change a reader could see counts as stale.
 */
export async function publishedStatus(
  client: SupabaseClient,
  songId: string,
): Promise<PublishedPage | null> {
  const { data, error } = await client.rpc('published_status', { p_song: songId })
  if (error) throw error
  const row = rows<{ slug: string; stale: boolean }>(data)[0]
  return row ? { slug: row.slug, stale: Boolean(row.stale) } : null
}

/**
 * Freeze the song's current state over its public copy, keeping the same link.
 * Returns the slug so the caller can redraw the page's preview card.
 */
export async function updatePublicSong(
  client: SupabaseClient,
  songId: string,
): Promise<string> {
  const { data, error } = await client.rpc('update_public_song', { p_song: songId })
  if (error) throw error
  if (typeof data !== 'string' || !data) throw new Error('The shared page could not be updated.')
  return data
}

export async function listInvites(
  client: SupabaseClient,
  songId: string,
): Promise<SongInvite[]> {
  const { data, error } = await client.rpc('list_song_invites', { p_song: songId })
  if (error) throw error
  return rows<{ token: string; role: ShareRole; created_at: string; expires_at: string | null }>(
    data,
  ).map((row) => ({
    token: row.token,
    role: row.role,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  }))
}

export async function revokeInvite(client: SupabaseClient, token: string): Promise<boolean> {
  const { data, error } = await client.rpc('revoke_song_invite', { p_token: token })
  if (error) throw error
  return Boolean(data)
}

/**
 * Hand the link to the OS share sheet where there is one (the Android build, a
 * phone browser), and fall back to the clipboard. A cancelled sheet is not a
 * failure, so it is reported apart from one.
 */
export async function shareOrCopy(
  url: string,
  title: string,
): Promise<'shared' | 'copied' | 'cancelled' | 'failed'> {
  const nav = navigator as Navigator & { share?: (data: ShareData) => Promise<void> }
  if (typeof nav.share === 'function') {
    try {
      await nav.share({ title, url })
      return 'shared'
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return 'cancelled'
    }
  }
  try {
    await navigator.clipboard.writeText(url)
    return 'copied'
  } catch {
    return 'failed'
  }
}

export async function createInvite(
  client: SupabaseClient,
  songId: string,
  role: ShareRole,
): Promise<string> {
  const { data, error } = await client.rpc('create_song_invite', {
    p_song: songId,
    p_role: role,
  })
  if (error) throw error
  const token = typeof data === 'string' ? data : null
  if (!token) throw new Error('The invite link could not be created.')
  return token
}

export async function acceptInvite(
  client: SupabaseClient,
  token: string,
): Promise<{ songId: string; title: string } | null> {
  const { data, error } = await client.rpc('accept_song_invite', { p_token: token })
  if (error) throw error
  const row = rows<{ song_id: string; title: string }>(data)[0]
  return row ? { songId: row.song_id, title: row.title } : null
}

export async function listMembers(
  client: SupabaseClient,
  songId: string,
): Promise<SongMember[]> {
  const { data, error } = await client.rpc('list_song_members', { p_song: songId })
  if (error) throw error
  return rows<{ user_id: string; email: string; role: SongMember['role'] }>(data).map((row) => ({
    userId: row.user_id,
    email: row.email,
    role: row.role,
  }))
}

export async function removeMember(
  client: SupabaseClient,
  songId: string,
  userId: string,
): Promise<boolean> {
  const { data, error } = await client.rpc('remove_song_member', {
    p_song: songId,
    p_user: userId,
  })
  if (error) throw error
  return Boolean(data)
}
