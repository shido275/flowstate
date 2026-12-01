import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  COVER_BUCKET,
  coverPath,
  downloadCover,
  isCoverPath,
  isMissingBucket,
  isMissingCover,
  listCoverPaths,
  removeCovers,
  uploadCover,
} from './covers'

const blob = new Blob(['art'], { type: 'image/jpeg' })

describe('storage errors', () => {
  it('tells a missing bucket apart from art that has not arrived', () => {
    // Storage answers both with a 400 and "not found", so the bucket check runs first.
    expect(isMissingBucket({ statusCode: 400, message: 'Bucket not found' })).toBe(true)
    expect(isMissingBucket({ statusCode: 404, message: 'Object not found' })).toBe(false)
    expect(isMissingCover({ statusCode: 404, message: 'Object not found' })).toBe(true)
  })

  it('does not call a permission error missing art', () => {
    const denied = { statusCode: 403, message: 'new row violates row-level security policy' }
    expect(isMissingBucket(denied)).toBe(false)
    expect(isMissingCover(denied)).toBe(false)
  })
})
const cover = { id: 'cover-1', type: 'image/jpeg' }

interface Call {
  bucket: string
  path: string
  options?: unknown
}

function fakeClient(handlers: {
  upload?: (path: string) => Promise<{ error: unknown }>
  download?: (path: string) => Promise<{ data: Blob | null; error: unknown }>
} = {}) {
  const calls: Call[] = []
  const client = {
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string, _body: Blob, options: unknown) => {
          calls.push({ bucket, path, options })
          return handlers.upload ? handlers.upload(path) : { error: null }
        },
        download: async (path: string) => {
          calls.push({ bucket, path })
          return handlers.download ? handlers.download(path) : { data: blob, error: null }
        },
      }),
    },
  } as unknown as SupabaseClient
  return { client, calls }
}

describe('cover storage', () => {
  it('keys an image by its song and cover id, in the private bucket', async () => {
    expect(coverPath('song-1', 'cover-2')).toBe('song-1/cover-2')
    expect(COVER_BUCKET).toBe('covers')

    const { client, calls } = fakeClient()
    await uploadCover(client, 'song-1', cover, blob)

    expect(calls[0]).toMatchObject({ bucket: 'covers', path: 'song-1/cover-1' })
    expect(calls[0].options).toMatchObject({ contentType: 'image/jpeg', upsert: true })
  })

  it('reads the image back as a blob', async () => {
    const { client, calls } = fakeClient()
    await expect(downloadCover(client, 'song-1', cover)).resolves.toBe(blob)
    expect(calls[0]).toMatchObject({ bucket: 'covers', path: 'song-1/cover-1' })
  })

  it('treats a cover nobody uploaded as absent', async () => {
    const { client } = fakeClient({
      download: async () => ({ data: null, error: { message: 'Object not found', statusCode: '404' } }),
    })
    await expect(downloadCover(client, 'song-1', cover)).resolves.toBeNull()

    expect(isMissingCover({ statusCode: 400 })).toBe(true)
    expect(isMissingCover({ status: 404 })).toBe(true)
    expect(isMissingCover(new Error('Object not found'))).toBe(true)
  })

  it('reports a real storage failure instead of pretending the art is gone', async () => {
    const failure = { message: 'Failed to fetch', statusCode: '503' }
    const { client } = fakeClient({ download: async () => ({ data: null, error: failure }) })
    await expect(downloadCover(client, 'song-1', cover)).rejects.toBe(failure)
    expect(isMissingCover(failure)).toBe(false)
  })

  it('surfaces a refused upload, which the sync then retries later', async () => {
    const failure = { message: 'new row violates row-level security policy', statusCode: '403' }
    const { client } = fakeClient({ upload: async () => ({ error: failure }) })
    await expect(uploadCover(client, 'song-1', cover, blob)).rejects.toBe(failure)
  })
})

describe('clearing the bucket', () => {
  it('lists every image, one folder per song', async () => {
    const listing: Record<string, { name: string }[]> = {
      '': [{ name: 'song-1' }, { name: 'song-2' }],
      'song-1': [{ name: 'cover-1' }],
      'song-2': [{ name: 'cover-2' }, { name: 'cover-3' }],
    }
    const client = {
      storage: {
        from: () => ({
          list: async (prefix: string) => ({ data: listing[prefix] ?? [], error: null }),
        }),
      },
    } as unknown as SupabaseClient

    await expect(listCoverPaths(client)).resolves.toEqual([
      'song-1/cover-1',
      'song-2/cover-2',
      'song-2/cover-3',
    ])
  })

  it('deletes images by path, and only names of the shape the bucket stores', async () => {
    const removed: string[][] = []
    const client = {
      storage: {
        from: () => ({
          remove: async (paths: string[]) => {
            removed.push(paths)
            return { error: null }
          },
        }),
      },
    } as unknown as SupabaseClient

    await removeCovers(client, ['song-1/cover-1', 'song-2/cover-2'])

    expect(removed).toEqual([['song-1/cover-1', 'song-2/cover-2']])
    expect(isCoverPath('song-1/cover-1')).toBe(true)
    expect(isCoverPath('song-1/cover-1/thumb')).toBe(false)
    expect(isCoverPath('cover-1')).toBe(false)
  })

  it('reports a listing the account is not allowed to make', async () => {
    const failure = { message: 'permission denied', statusCode: '403' }
    const client = {
      storage: { from: () => ({ list: async () => ({ data: null, error: failure }) }) },
    } as unknown as SupabaseClient

    await expect(listCoverPaths(client)).rejects.toBe(failure)
  })
})
