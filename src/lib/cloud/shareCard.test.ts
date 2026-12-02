import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { renderSongPng } from '../export'
import { newSong } from '../../types'
import { removeShareCard, uploadShareCard } from './shareCard'

vi.mock('../export', () => ({
  renderSongPng: vi.fn(async () => new Blob(['png'], { type: 'image/png' })),
}))

function fakeClient(parts: Record<string, unknown>): SupabaseClient {
  return parts as unknown as SupabaseClient
}

describe('public preview cards', () => {
  it('draws the square card and sends it under the slug', async () => {
    const upload = vi.fn(async () => ({ data: { path: 'a1b2c3.png' }, error: null }))
    const from = vi.fn(() => ({ upload, remove: vi.fn() }))

    await expect(
      uploadShareCard(fakeClient({ storage: { from } }), 'a1b2c3', newSong()),
    ).resolves.toBe('a1b2c3.png')

    expect(from).toHaveBeenCalledWith('share')
    expect(renderSongPng).toHaveBeenCalledWith(expect.anything(), false, true)
    expect(upload).toHaveBeenCalledWith('a1b2c3.png', expect.any(Blob), {
      contentType: 'image/png',
      cacheControl: '3600',
      upsert: true,
    })
  })

  it('surfaces an upload the account refuses', async () => {
    const upload = vi.fn(async () => ({
      data: null,
      error: { message: 'new row violates row-level security policy' },
    }))
    const from = vi.fn(() => ({ upload, remove: vi.fn() }))

    await expect(
      uploadShareCard(fakeClient({ storage: { from } }), 'a1b2c3', newSong()),
    ).rejects.toEqual({ message: 'new row violates row-level security policy' })
  })

  it('removes the card by the path it wrote', async () => {
    const remove = vi.fn(async () => ({ data: [], error: null }))
    const from = vi.fn(() => ({ remove, upload: vi.fn() }))

    await removeShareCard(fakeClient({ storage: { from } }), 'a1b2c3')

    expect(from).toHaveBeenCalledWith('share')
    expect(remove).toHaveBeenCalledWith(['a1b2c3.png'])
  })

  it('reports a removal the account refuses', async () => {
    const remove = vi.fn(async () => ({ data: null, error: { message: 'not allowed' } }))
    const from = vi.fn(() => ({ remove, upload: vi.fn() }))

    await expect(removeShareCard(fakeClient({ storage: { from } }), 'a1b2c3')).rejects.toEqual({
      message: 'not allowed',
    })
  })
})
