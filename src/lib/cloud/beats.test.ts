import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  BEATS_BUCKET,
  beatPath,
  beatUploadProblem,
  downloadBeatAudio,
  isBeatPath,
  uploadBeatAudio,
} from './beats'

function clientWith(storage: Record<string, unknown>) {
  const from = vi.fn((bucket: string) => {
    expect(bucket).toBe(BEATS_BUCKET)
    return storage
  })
  return { client: { storage: { from } } as unknown as SupabaseClient, from }
}

describe('beat object paths', () => {
  it('puts the song in the path the bucket policies read', () => {
    expect(beatPath('song-1', 'beat-1')).toBe('song-1/beat-1')
  })

  it('accepts exactly one folder and one file', () => {
    expect(isBeatPath('song-1/beat-1')).toBe(true)
    expect(isBeatPath('beat-1')).toBe(false)
    expect(isBeatPath('song-1/beat-1/extra')).toBe(false)
  })
})

describe('beat upload failures', () => {
  it('names a missing bucket, which no retry can fix', () => {
    expect(beatUploadProblem({ message: 'Bucket not found', statusCode: '404' })).toEqual({
      reason: 'the “beats” bucket isn’t set up yet',
      permanent: true,
    })
  })

  it('names a file over the bucket cap', () => {
    const problem = beatUploadProblem({ message: 'Payload too large', statusCode: '413' })
    expect(problem.permanent).toBe(true)
    expect(problem.reason).toContain('40 MB')
  })

  it('names a policy refusal as this account not being allowed to add beats', () => {
    expect(beatUploadProblem({ message: 'new row violates row-level security policy' })).toEqual({
      reason: 'this account can’t add beats to the song',
      permanent: true,
    })
  })

  it('treats a dropped connection as worth the Retry button', () => {
    expect(beatUploadProblem(new TypeError('Failed to fetch'))).toEqual({
      reason: 'the connection dropped',
      permanent: false,
    })
  })

  it('passes any other message through, without calling it permanent', () => {
    expect(beatUploadProblem({ message: 'Service unavailable' })).toEqual({
      reason: 'Service unavailable',
      permanent: false,
    })
  })
})

describe('beat audio transfers', () => {
  it('uploads under the song with the blob’s own audio type', async () => {
    const upload = vi.fn(async () => ({ data: { path: 'song-1/beat-1' }, error: null }))
    const { client, from } = clientWith({ upload })
    const blob = new Blob(['audio'], { type: 'audio/wav' })

    await uploadBeatAudio(client, 'song-1', 'beat-1', blob)

    expect(from).toHaveBeenCalled()
    expect(upload).toHaveBeenCalledWith('song-1/beat-1', blob, {
      contentType: 'audio/wav',
      cacheControl: '31536000',
      upsert: true,
    })
  })

  it('falls back to audio/mpeg when the picker gave the file no type', async () => {
    const upload = vi.fn(async () => ({ data: null, error: null }))
    const { client } = clientWith({ upload })

    await uploadBeatAudio(client, 'song-1', 'beat-2', new Blob(['audio'], { type: '' }))

    expect(upload).toHaveBeenCalledWith(
      'song-1/beat-2',
      expect.any(Blob),
      expect.objectContaining({ contentType: 'audio/mpeg' }),
    )
  })

  it('rethrows what Storage said, so the engine can name the missing bucket', async () => {
    const error = { statusCode: 400, message: 'Bucket not found' }
    const { client } = clientWith({ upload: vi.fn(async () => ({ data: null, error })) })

    await expect(uploadBeatAudio(client, 'song-1', 'beat-1', new Blob(['a']))).rejects.toEqual(
      error,
    )
  })

  it('answers null for a beat that was never uploaded', async () => {
    const { client } = clientWith({
      download: vi.fn(async () => ({
        data: null,
        error: { statusCode: 404, message: 'Object not found' },
      })),
    })

    await expect(downloadBeatAudio(client, 'song-1', 'beat-1')).resolves.toBeNull()
  })

  it('rethrows a real download failure instead of calling it a missing beat', async () => {
    const error = { statusCode: 500, message: 'Internal error' }
    const { client } = clientWith({ download: vi.fn(async () => ({ data: null, error })) })

    await expect(downloadBeatAudio(client, 'song-1', 'beat-1')).rejects.toEqual(error)
  })
})
