import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  listInvites,
  publishSong,
  publishedSlug,
  revokeInvite,
  unpublishSong,
} from './sharing'

function fakeClient(parts: Record<string, unknown>): SupabaseClient {
  return parts as unknown as SupabaseClient
}

describe('public links', () => {
  it('returns the slug the account minted', async () => {
    const rpc = vi.fn(async () => ({ data: 'a1b2c3d4e5f60718', error: null }))
    await expect(publishSong(fakeClient({ rpc }), 'song-1')).resolves.toBe('a1b2c3d4e5f60718')
    expect(rpc).toHaveBeenCalledWith('publish_song', { p_song: 'song-1' })
  })

  it('refuses an empty answer instead of handing out a broken link', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: null }))
    await expect(publishSong(fakeClient({ rpc }), 'song-1')).rejects.toThrow(/public link/)
  })

  it('surfaces the account’s error', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { message: 'You cannot publish this song' } }))
    await expect(publishSong(fakeClient({ rpc }), 'song-1')).rejects.toEqual({
      message: 'You cannot publish this song',
    })
  })

  it('reads whether a song is published', async () => {
    const maybeSingle = vi.fn(async () => ({ data: { slug: 'abc123' }, error: null }))
    const eq = vi.fn(() => ({ maybeSingle }))
    const select = vi.fn(() => ({ eq }))
    const from = vi.fn(() => ({ select }))
    await expect(publishedSlug(fakeClient({ from }), 'song-1')).resolves.toBe('abc123')
    expect(from).toHaveBeenCalledWith('song_publications')
  })

  it('treats a song with no row as unpublished', async () => {
    const maybeSingle = vi.fn(async () => ({ data: null, error: null }))
    const eq = vi.fn(() => ({ maybeSingle }))
    const select = vi.fn(() => ({ eq }))
    await expect(
      publishedSlug(fakeClient({ from: () => ({ select }) }), 'song-1'),
    ).resolves.toBeNull()
  })

  it('reports whether taking the page down worked', async () => {
    const rpc = vi.fn(async () => ({ data: true, error: null }))
    await expect(unpublishSong(fakeClient({ rpc }), 'song-1')).resolves.toBe(true)
    expect(rpc).toHaveBeenCalledWith('unpublish_song', { p_song: 'song-1' })
  })
})

describe('invite links', () => {
  it('reads a link list in the app’s shape', async () => {
    const rpc = vi.fn(async () => ({
      data: [
        {
          token: 't-1',
          role: 'editor',
          created_at: '2026-12-01T10:00:00Z',
          expires_at: null,
        },
        {
          token: 't-2',
          role: 'viewer',
          created_at: '2026-11-20T10:00:00Z',
          expires_at: '2026-12-04T10:00:00Z',
        },
      ],
      error: null,
    }))
    await expect(listInvites(fakeClient({ rpc }), 'song-1')).resolves.toEqual([
      { token: 't-1', role: 'editor', createdAt: '2026-12-01T10:00:00Z', expiresAt: null },
      {
        token: 't-2',
        role: 'viewer',
        createdAt: '2026-11-20T10:00:00Z',
        expiresAt: '2026-12-04T10:00:00Z',
      },
    ])
  })

  it('accepts a single object as well as an array', async () => {
    const rpc = vi.fn(async () => ({
      data: { token: 't-1', role: 'viewer', created_at: '2026-12-01T10:00:00Z', expires_at: null },
      error: null,
    }))
    const list = await listInvites(fakeClient({ rpc }), 'song-1')
    expect(list).toHaveLength(1)
    expect(list[0].role).toBe('viewer')
  })

  it('reports whether a revoke went through', async () => {
    const rpc = vi.fn(async () => ({ data: false, error: null }))
    await expect(revokeInvite(fakeClient({ rpc }), 't-1')).resolves.toBe(false)
    expect(rpc).toHaveBeenCalledWith('revoke_song_invite', { p_token: 't-1' })
  })
})
