import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  inviteUrl,
  listInvites,
  publicUrl,
  publishSong,
  publishedSongs,
  publishedStatus,
  revokeInvite,
  takeDownSongPage,
  unpublishSong,
  updatePublicSong,
} from './sharing'

function fakeClient(parts: Record<string, unknown>): SupabaseClient {
  return parts as unknown as SupabaseClient
}

describe('share addresses', () => {
  const here = 'https://app.test/#/song/song-1'

  beforeEach(() => {
    vi.stubGlobal('window', { location: { href: here } })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('never infers the preview function from the cloud project alone', () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://cloud.test')
    vi.stubEnv('VITE_SONG_PAGE_URL', '')
    expect(publicUrl('abc123')).toBe('https://app.test/#/s/abc123')
    expect(inviteUrl('tok')).toBe('https://app.test/?invite=tok')
  })

  it('uses the configured preview base for pages and invites', () => {
    vi.stubEnv('VITE_SONG_PAGE_URL', 'https://pages.test/functions/v1/song-page/')
    expect(publicUrl('abc123')).toBe('https://pages.test/functions/v1/song-page/abc123')
    expect(inviteUrl('tok')).toBe('https://pages.test/functions/v1/song-page/invite/tok')
  })

  it('ignores a value that is not an http address', () => {
    vi.stubEnv('VITE_SONG_PAGE_URL', 'song-page')
    expect(publicUrl('abc123')).toBe('https://app.test/#/s/abc123')
    expect(inviteUrl('tok')).toBe('https://app.test/?invite=tok')
  })
})

describe('public links', () => {
  it('returns the slug the account minted', async () => {
    const rpc = vi.fn(async () => ({ data: 'a1b2c3d4e5f60718', error: null }))
    await expect(publishSong(fakeClient({ rpc }), 'song-1')).resolves.toBe('a1b2c3d4e5f60718')
    expect(rpc).toHaveBeenCalledWith('publish_song', { p_song: 'song-1' })
  })

  it('refuses an empty answer instead of handing out a broken link', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: null }))
    await expect(publishSong(fakeClient({ rpc }), 'song-1')).rejects.toThrow(/could not be shared/)
  })

  it('surfaces the account’s error', async () => {
    const rpc = vi.fn(async () => ({
      data: null,
      error: { message: 'You cannot share a page for this song' },
    }))
    await expect(publishSong(fakeClient({ rpc }), 'song-1')).rejects.toEqual({
      message: 'You cannot share a page for this song',
    })
  })

  it('reads whether a song is published and whether its copy is behind', async () => {
    const rpc = vi.fn(async () => ({ data: [{ slug: 'abc123', stale: true }], error: null }))
    await expect(publishedStatus(fakeClient({ rpc }), 'song-1')).resolves.toEqual({
      slug: 'abc123',
      stale: true,
    })
    expect(rpc).toHaveBeenCalledWith('published_status', { p_song: 'song-1' })
  })

  it('treats a song with no row as unpublished', async () => {
    const rpc = vi.fn(async () => ({ data: [], error: null }))
    await expect(publishedStatus(fakeClient({ rpc }), 'song-1')).resolves.toBeNull()
  })

  it('treats a null stale flag as current, not stale', async () => {
    const rpc = vi.fn(async () => ({ data: [{ slug: 'abc123', stale: null }], error: null }))
    await expect(publishedStatus(fakeClient({ rpc }), 'song-1')).resolves.toEqual({
      slug: 'abc123',
      stale: false,
    })
  })

  it('updates the frozen copy and returns its slug', async () => {
    const rpc = vi.fn(async () => ({ data: 'abc123', error: null }))
    await expect(updatePublicSong(fakeClient({ rpc }), 'song-1')).resolves.toBe('abc123')
    expect(rpc).toHaveBeenCalledWith('update_public_song', { p_song: 'song-1' })
  })

  it('refuses an empty answer instead of claiming the page changed', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: null }))
    await expect(updatePublicSong(fakeClient({ rpc }), 'song-1')).rejects.toThrow(/could not be updated/)
  })

  it('reports whether taking the page down worked', async () => {
    const rpc = vi.fn(async () => ({ data: true, error: null }))
    await expect(unpublishSong(fakeClient({ rpc }), 'song-1')).resolves.toBe(true)
    expect(rpc).toHaveBeenCalledWith('unpublish_song', { p_song: 'song-1' })
  })
})

describe('the library’s live pages', () => {
  it('reads every page the account can see in one call', async () => {
    const rpc = vi.fn(async () => ({
      data: [
        { song_id: 'song-1', slug: 'abc123' },
        { song_id: 'song-2', slug: 'def456' },
      ],
      error: null,
    }))
    await expect(publishedSongs(fakeClient({ rpc }))).resolves.toEqual([
      { songId: 'song-1', slug: 'abc123' },
      { songId: 'song-2', slug: 'def456' },
    ])
    expect(rpc).toHaveBeenCalledWith('my_publications')
  })

  it('accepts an empty index', async () => {
    const rpc = vi.fn(async () => ({ data: [], error: null }))
    await expect(publishedSongs(fakeClient({ rpc }))).resolves.toEqual([])
  })
})

describe('taking a page down from a list', () => {
  const client = (remove: ReturnType<typeof vi.fn>, rpc: ReturnType<typeof vi.fn>) =>
    fakeClient({ storage: { from: () => ({ remove }) }, rpc })

  it('removes the card before retiring the page', async () => {
    const remove = vi.fn(async () => ({ data: [], error: null }))
    const rpc = vi.fn(async () => ({ data: true, error: null }))

    await expect(takeDownSongPage(client(remove, rpc), 'song-1', 'abc123')).resolves.toEqual({
      retired: true,
      cardRemoved: true,
    })
    expect(remove).toHaveBeenCalledWith(['abc123.png'])
    expect(rpc).toHaveBeenCalledWith('unpublish_song', { p_song: 'song-1' })
    expect(remove.mock.invocationCallOrder[0]).toBeLessThan(rpc.mock.invocationCallOrder[0])
  })

  it('still retires the page when the card cannot be removed', async () => {
    const remove = vi.fn(async () => ({ data: null, error: { message: 'not allowed' } }))
    const rpc = vi.fn(async () => ({ data: true, error: null }))

    await expect(takeDownSongPage(client(remove, rpc), 'song-1', 'abc123')).resolves.toEqual({
      retired: true,
      cardRemoved: false,
    })
  })

  it('reports a refusal to retire the page', async () => {
    const remove = vi.fn(async () => ({ data: [], error: null }))
    const rpc = vi.fn(async () => ({ data: false, error: null }))

    await expect(takeDownSongPage(client(remove, rpc), 'song-1', 'abc123')).resolves.toEqual({
      retired: false,
      cardRemoved: true,
    })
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
