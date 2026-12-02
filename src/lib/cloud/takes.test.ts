import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  TAKES_BUCKET,
  downloadTakeAudio,
  isTakePath,
  listSongTakeIds,
  listTakePaths,
  removeTakes,
  takePath,
  takeUploadProblem,
  uploadTakeAudio,
} from './takes'

const blob = new Blob(['song'], { type: 'audio/wav' })

interface Call {
  bucket: string
  path: string
  options?: unknown
}

function fakeClient(
  handlers: {
    upload?: (path: string) => Promise<{ error: unknown }>
    download?: (path: string) => Promise<{ data: Blob | null; error: unknown }>
  } = {},
) {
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

describe('take storage', () => {
  it('keys audio by its song and take id, in the private bucket', async () => {
    expect(takePath('song-1', 'take-2')).toBe('song-1/take-2')
    expect(TAKES_BUCKET).toBe('takes')

    const { client, calls } = fakeClient()
    await uploadTakeAudio(client, 'song-1', 'take-2', blob)

    expect(calls[0]).toMatchObject({ bucket: 'takes', path: 'song-1/take-2' })
    expect(calls[0].options).toMatchObject({ contentType: 'audio/wav', upsert: true })
  })

  it('falls back to an audio type when the blob has none', async () => {
    const { client, calls } = fakeClient()
    await uploadTakeAudio(client, 'song-1', 'take-2', new Blob(['song']))
    expect(calls[0].options).toMatchObject({ contentType: 'audio/mpeg' })
  })

  it('reads the audio back as a blob', async () => {
    const { client, calls } = fakeClient()
    await expect(downloadTakeAudio(client, 'song-1', 'take-2')).resolves.toBe(blob)
    expect(calls[0]).toMatchObject({ bucket: 'takes', path: 'song-1/take-2' })
  })

  it('treats audio nobody uploaded as absent', async () => {
    const { client } = fakeClient({
      download: async () => ({ data: null, error: { message: 'Object not found', statusCode: '404' } }),
    })
    await expect(downloadTakeAudio(client, 'song-1', 'take-2')).resolves.toBeNull()
  })

  it('reports a real storage failure instead of pretending the audio is gone', async () => {
    const failure = { message: 'Failed to fetch', statusCode: '503' }
    const { client } = fakeClient({ download: async () => ({ data: null, error: failure }) })
    await expect(downloadTakeAudio(client, 'song-1', 'take-2')).rejects.toBe(failure)
  })

  it('surfaces a refused upload, which the sync then retries later', async () => {
    const failure = { message: 'new row violates row-level security policy', statusCode: '403' }
    const { client } = fakeClient({ upload: async () => ({ error: failure }) })
    await expect(uploadTakeAudio(client, 'song-1', 'take-2', blob)).rejects.toBe(failure)
  })
})

describe('upload failures', () => {
  it('names a missing bucket, which no retry can fix', () => {
    expect(takeUploadProblem({ message: 'Bucket not found', statusCode: '404' })).toEqual({
      reason: 'the “takes” bucket isn’t set up yet',
      permanent: true,
    })
  })

  it('names a file over the bucket cap, which no retry can fix', () => {
    const problem = takeUploadProblem({ message: 'Payload too large', statusCode: '413' })
    expect(problem.permanent).toBe(true)
    expect(problem.reason).toContain('60 MB')
  })

  it('names a policy refusal as this account not being allowed to add takes', () => {
    expect(takeUploadProblem({ message: 'new row violates row-level security policy' })).toEqual({
      reason: 'this account can’t add takes to the song',
      permanent: true,
    })
  })

  it('treats a dropped connection as worth another try', () => {
    expect(takeUploadProblem(new TypeError('Failed to fetch'))).toEqual({
      reason: 'the connection dropped',
      permanent: false,
    })
  })

  it('passes any other message through, without calling it permanent', () => {
    expect(takeUploadProblem({ message: 'Service unavailable' })).toEqual({
      reason: 'Service unavailable',
      permanent: false,
    })
  })
})

describe('clearing take audio', () => {
  it('lists every take, one folder per song', async () => {
    const listing: Record<string, { name: string }[]> = {
      '': [{ name: 'song-1' }, { name: 'song-2' }],
      'song-1': [{ name: 'take-1' }],
      'song-2': [{ name: 'take-2' }, { name: 'take-3' }],
    }
    const client = {
      storage: {
        from: () => ({
          list: async (prefix: string) => ({ data: listing[prefix] ?? [], error: null }),
        }),
      },
    } as unknown as SupabaseClient

    await expect(listTakePaths(client)).resolves.toEqual([
      'song-1/take-1',
      'song-2/take-2',
      'song-2/take-3',
    ])
  })

  it('deletes audio by path, and only names of the shape the bucket stores', async () => {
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

    await removeTakes(client, ['song-1/take-1', 'song-2/take-2'])

    expect(removed).toEqual([['song-1/take-1', 'song-2/take-2']])
    expect(isTakePath('song-1/take-1')).toBe(true)
    expect(isTakePath('song-1/take-1/part')).toBe(false)
    expect(isTakePath('take-1')).toBe(false)
  })

  it('reads which takes one song holds without downloading any audio', async () => {
    const listing: Record<string, { name: string }[]> = {
      'song-1': [{ name: 'take-1' }, { name: 'take-2' }],
    }
    const listed: string[] = []
    const client = {
      storage: {
        from: () => ({
          list: async (prefix: string) => {
            listed.push(prefix)
            return { data: listing[prefix] ?? [], error: null }
          },
        }),
      },
    } as unknown as SupabaseClient

    await expect(listSongTakeIds(client, 'song-1')).resolves.toEqual(
      new Set(['take-1', 'take-2']),
    )
    expect(listed).toEqual(['song-1'])
  })

  it('reports a listing the account is not allowed to make', async () => {
    const failure = { message: 'permission denied', statusCode: '403' }
    const client = {
      storage: { from: () => ({ list: async () => ({ data: null, error: failure }) }) },
    } as unknown as SupabaseClient

    await expect(listTakePaths(client)).rejects.toBe(failure)
  })
})
