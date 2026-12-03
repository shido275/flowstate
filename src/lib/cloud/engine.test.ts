import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { DEFAULT_SETTINGS, emptyState, type AppState, type Song } from '../../types'
import {
  createSyncEngine,
  type BeatSyncDeps,
  type CoverSyncDeps,
  type SyncStatus,
  type TakeSyncDeps,
} from './engine'

const song = (id: string, updatedAt: number, extra: Partial<Song> = {}): Song => ({
  id,
  title: id,
  sections: [],
  takes: [],
  folder: 'Drafts',
  genre: 'hiphop',
  bpm: 90,
  beatStyle: 'trap',
  topic: '',
  keywords: [],
  notes: '',
  createdAt: 1,
  updatedAt,
  ...extra,
})

interface Row {
  id: string
  revision: number
  doc: Song
  updated_at: string
}

/**
 * The smallest Supabase-shaped object the engine actually uses: push_song, one
 * read and one upsert. It mirrors the server's optimistic concurrency, so a
 * stale expectation comes back as "no row" exactly like the real function.
 */
class FakeCloud {
  rows = new Map<string, Row>()
  prefs: { doc: Record<string, unknown>; updated_at: string } | null = null
  /** Pushes the server answers with no row, as it does on a moved revision. */
  rejects = new Set<string>()
  /** Pushes that raise, like the payload cap does. */
  throws = new Set<string>()
  sinceValues: (string | null)[] = []
  private clock = Date.UTC(2026, 0, 1)

  stamp(): string {
    this.clock += 1000
    return new Date(this.clock).toISOString()
  }

  put(doc: Song, revision = 1): Row {
    const row = { id: doc.id, revision, doc, updated_at: this.stamp() }
    this.rows.set(doc.id, row)
    return row
  }

  client(): SupabaseClient {
    const cloud = this

    const rpc = async (name: string, args: Record<string, unknown>) => {
      if (name !== 'push_song') return { data: null, error: null }
      const doc = args.p_doc as Song
      if (cloud.throws.has(doc.id)) {
        return { data: null, error: { message: 'That song is too large to sync (limit 256 KB)' } }
      }
      if (cloud.rejects.has(doc.id)) return { data: null, error: null }
      const existing = cloud.rows.get(doc.id)
      const expected = args.p_expected as number | null
      if (existing && expected !== null && existing.revision !== Number(expected)) {
        return { data: null, error: null }
      }
      const revision = existing ? existing.revision + 1 : 1
      cloud.put(doc, revision)
      return { data: [{ revision }], error: null }
    }

    const from = (table: string) => {
      if (table === 'songs') {
        const state: { since: string | null } = { since: null }
        const run = () => {
          cloud.sinceValues.push(state.since)
          const rows = [...cloud.rows.values()].filter(
            (row) => !state.since || Date.parse(row.updated_at) > Date.parse(state.since),
          )
          return { data: rows, error: null }
        }
        const builder = {
          select: () => builder,
          gt: (_column: string, value: string) => {
            state.since = value
            return builder
          },
          then: (resolve: (value: unknown) => unknown) => resolve(run()),
        }
        return builder
      }

      let mode: 'read' | 'upsert' = 'read'
      let payload: { doc: Record<string, unknown> } | null = null
      const builder = {
        select: () => builder,
        upsert: (values: { doc: Record<string, unknown> }) => {
          mode = 'upsert'
          payload = values
          return builder
        },
        maybeSingle: async () => {
          if (mode === 'upsert' && payload) {
            cloud.prefs = { doc: payload.doc, updated_at: cloud.stamp() }
            return { data: { updated_at: cloud.prefs.updated_at }, error: null }
          }
          return { data: cloud.prefs, error: null }
        },
      }
      return builder
    }

    return { rpc, from } as unknown as SupabaseClient
  }
}

function harness(
  cloud: FakeCloud,
  initial: Partial<AppState> = {},
  covers?: CoverSyncDeps,
  takes?: TakeSyncDeps,
  beats?: BeatSyncDeps,
) {
  let state: AppState = { ...emptyState(), ...initial }
  const statuses: SyncStatus[] = []
  const errors: (string | null)[] = []
  const retries: (() => unknown)[] = []

  const engine = createSyncEngine({
    getClient: () => cloud.client(),
    getUserId: () => 'user-1',
    isSignedIn: () => true,
    getState: () => state,
    apply: (patch) => {
      state = { ...state, ...patch }
    },
    onStatus: (next) => statuses.push(next),
    onSynced: () => undefined,
    onError: (message) => errors.push(message),
    online: () => true,
    now: () => Date.parse(cloud.stamp()),
    covers,
    takes,
    beats,
    retry: (run) => {
      retries.push(run)
    },
  })

  const drainRetries = async () => {
    for (let i = 0; i < 8; i++) {
      const next = retries.shift()
      if (!next) return
      await next()
    }
  }

  return {
    engine,
    getState: () => state,
    setState: (next: AppState) => {
      state = next
    },
    statuses,
    errors,
    retries,
    drainRetries,
  }
}

describe('sync engine', () => {
  it('pulls songs the cloud has and reports one clean pass', async () => {
    const cloud = new FakeCloud()
    cloud.put(song('cloud', 200))
    const h = harness(cloud)

    await h.engine.sync('full')

    expect(h.getState().songs.map((s) => s.id)).toEqual(['cloud'])
    expect(h.statuses.at(-1)).toBe('synced')
    expect(h.errors.at(-1)).toBeNull()
  })

  it('pushes songs the cloud has never seen', async () => {
    const cloud = new FakeCloud()
    const h = harness(cloud, { songs: [song('mine', 100)] })

    await h.engine.sync('full')

    expect(cloud.rows.get('mine')?.doc.id).toBe('mine')
  })

  it('never deletes a cloud row, so an empty device cannot wipe the account', async () => {
    const cloud = new FakeCloud()
    cloud.put(song('kept', 100))
    const h = harness(cloud)

    // Before the first full read a push is a no-op, not a delete pass.
    await h.engine.sync('push')
    expect(cloud.rows.size).toBe(1)

    await h.engine.sync('full')
    expect([...cloud.rows.keys()]).toEqual(['kept'])
    expect(h.getState().songs.map((s) => s.id)).toEqual(['kept'])
  })

  it('sends a purge as a tombstone instead of dropping the row', async () => {
    const cloud = new FakeCloud()
    cloud.put(song('gone', 100))
    const h = harness(cloud)
    await h.engine.sync('full')

    h.setState({
      ...h.getState(),
      songs: h.getState().songs.map((s) => ({ ...s, purgedAt: 500, updatedAt: 500 })),
    })
    await h.engine.sync('push')

    expect(cloud.rows.get('gone')?.doc.purgedAt).toBe(500)
    expect(cloud.rows.get('gone')?.revision).toBe(2)
    expect(h.errors.at(-1)).toBeNull()
  })

  it('takes a newer cloud purge over a local copy', async () => {
    const cloud = new FakeCloud()
    cloud.put(song('gone', 900, { purgedAt: 900 }))
    const h = harness(cloud, { songs: [song('gone', 100)] })

    await h.engine.sync('full')

    expect(h.getState().songs[0].purgedAt).toBe(900)
  })

  it('rereads before retrying a push the server refused', async () => {
    const cloud = new FakeCloud()
    cloud.put(song('a', 100))
    cloud.rejects.add('a')
    const h = harness(cloud)
    await h.engine.sync('full')

    h.setState({ ...h.getState(), songs: [song('a', 400)] })
    await h.engine.sync('push')

    expect(h.retries).toHaveLength(1)
    expect(h.errors.some((message) => message && message.includes('Couldn’t save'))).toBe(false)

    cloud.rejects.delete('a')
    await h.drainRetries()

    expect(cloud.rows.get('a')?.doc.updatedAt).toBe(400)
    expect(h.errors.at(-1)).toBeNull()
    expect(h.statuses.at(-1)).toBe('synced')
  })

  it('reports a push the server keeps refusing instead of looping forever', async () => {
    const cloud = new FakeCloud()
    cloud.put(song('a', 100))
    cloud.rejects.add('a')
    const h = harness(cloud)
    await h.engine.sync('full')

    h.setState({ ...h.getState(), songs: [song('a', 400)] })
    await h.engine.sync('push')
    await h.drainRetries()

    expect(h.errors.some((message) => message && message.includes('Couldn’t save'))).toBe(true)
    expect(h.statuses.at(-1)).toBe('error')
    expect(h.retries).toHaveLength(0)
  })

  it('surfaces a server error as an error, not a sync', async () => {
    const cloud = new FakeCloud()
    cloud.throws.add('big')
    const h = harness(cloud, { songs: [song('big', 100)] })

    await h.engine.sync('full')

    expect(h.errors.at(-1)).toContain('too large')
    expect(h.statuses.at(-1)).toBe('error')
    expect(h.statuses).not.toContain('synced')
  })

  it('only downloads rows that changed after the first pass', async () => {
    const cloud = new FakeCloud()
    cloud.put(song('a', 100))
    const h = harness(cloud)

    await h.engine.sync('full')
    expect(cloud.sinceValues[0]).toBeNull()

    cloud.put(song('b', 200))
    await h.engine.sync('full')

    expect(cloud.sinceValues[1]).not.toBeNull()
    expect(h.getState().songs.map((s) => s.id).sort()).toEqual(['a', 'b'])
  })

  it('finds a shared song that arrived with an older timestamp (an invite)', async () => {
    const cloud = new FakeCloud()
    cloud.prefs = { doc: { folders: ['Drafts'], vault: [], lexicon: {} }, updated_at: cloud.stamp() }
    const h = harness(cloud)
    await h.engine.sync('full')

    // Accepting an invite can add a row that is older than this device's last sync,
    // which the incremental read never asks for.
    cloud.rows.set('shared', {
      id: 'shared',
      revision: 1,
      doc: song('shared', 100),
      updated_at: new Date(Date.UTC(2025, 11, 31)).toISOString(),
    })
    await h.engine.sync('full')
    expect(h.getState().songs.map((s) => s.id)).not.toContain('shared')

    await h.engine.refresh()
    expect(h.getState().songs.map((s) => s.id)).toContain('shared')
    expect(cloud.sinceValues.at(-1)).toBeNull()
  })

  it('does not rewrite unchanged songs on a later pass', async () => {
    const cloud = new FakeCloud()
    cloud.put(song('a', 100))
    const h = harness(cloud)

    await h.engine.sync('full')
    const revision = cloud.rows.get('a')?.revision

    await h.engine.sync('full')

    expect(cloud.rows.get('a')?.revision).toBe(revision)
  })

  it('lets the cloud settings win when only the cloud moved', async () => {
    const cloud = new FakeCloud()
    cloud.prefs = {
      doc: {
        settings: { ...DEFAULT_SETTINGS, bpm: 140 },
        folders: ['Drafts'],
        vault: [],
        lexicon: {},
      },
      updated_at: new Date(Date.UTC(2026, 0, 2)).toISOString(),
    }
    const h = harness(cloud)

    await h.engine.sync('full')

    expect(h.getState().settings.bpm).toBe(140)
  })

  it('pushes settings changed here', async () => {
    const cloud = new FakeCloud()
    const h = harness(cloud)
    await h.engine.sync('full')

    h.setState({
      ...h.getState(),
      settings: { ...h.getState().settings, bpm: 122 },
    })
    await h.engine.sync('push')

    expect(cloud.prefs?.doc).toMatchObject({ settings: { bpm: 122 } })
  })
})

describe('cover art', () => {
  const withCover = (id: string, coverId: string, updatedAt = 100): Song =>
    song(id, updatedAt, { cover: { id: coverId, type: 'image/jpeg' } })

  function fakes() {
    const store = new Map<string, Blob>()
    const bucket = new Map<string, Blob>()
    const covers: CoverSyncDeps = {
      read: async (id) => store.get(id) ?? null,
      write: async (id, blob) => {
        store.set(id, blob)
      },
      upload: async (_client, doc, id, blob) => {
        bucket.set(`${doc.id}/${id}`, blob)
      },
      download: async (_client, doc, id) => bucket.get(`${doc.id}/${id}`) ?? null,
      list: async () => [...bucket.keys()],
      remove: async (_client, paths) => {
        for (const path of paths) bucket.delete(path)
      },
    }
    return { store, bucket, covers }
  }

  it('copies a local cover up once the song is in the cloud', async () => {
    const cloud = new FakeCloud()
    const { store, bucket, covers } = fakes()
    const blob = new Blob(['art'], { type: 'image/jpeg' })
    store.set('cover-1', blob)
    const h = harness(cloud, { songs: [withCover('a', 'cover-1')] }, covers)

    await h.engine.sync('full')

    expect(cloud.rows.has('a')).toBe(true)
    expect(bucket.get('a/cover-1')).toBe(blob)
  })

  it('downloads the art a pulled song carries', async () => {
    const cloud = new FakeCloud()
    const { store, bucket, covers } = fakes()
    const blob = new Blob(['shared'], { type: 'image/jpeg' })
    cloud.put(withCover('shared', 'cover-9'))
    bucket.set('shared/cover-9', blob)
    const h = harness(cloud, {}, covers)

    await h.engine.sync('full')

    expect(h.getState().songs.map((s) => s.id)).toContain('shared')
    expect(store.get('cover-9')).toBe(blob)
  })

  it('keeps the lyrics synced when the artwork cannot be stored', async () => {
    const cloud = new FakeCloud()
    const { store, covers } = fakes()
    covers.upload = async () => {
      throw new Error('new row violates row-level security policy')
    }
    store.set('cover-2', new Blob(['art']))
    const h = harness(cloud, { songs: [withCover('a', 'cover-2')] }, covers)

    await h.engine.sync('full')

    expect(cloud.rows.has('a')).toBe(true)
    expect(h.statuses.at(-1)).toBe('synced')
    expect(h.errors.at(-1)).toBeNull()
  })

  it('clears the image of a song purged here', async () => {
    const cloud = new FakeCloud()
    const { store, bucket, covers } = fakes()
    store.set('cover-1', new Blob(['art']))
    const h = harness(cloud, { songs: [withCover('a', 'cover-1')] }, covers)
    await h.engine.sync('full')
    expect(bucket.has('a/cover-1')).toBe(true)

    h.setState({
      ...h.getState(),
      songs: h.getState().songs.map((s) => ({ ...s, purgedAt: 500, updatedAt: 500 })),
    })
    await h.engine.sync('push')

    expect(bucket.has('a/cover-1')).toBe(false)
    // The tombstone still names the cover, which is what made the image findable.
    expect(cloud.rows.get('a')?.doc).toMatchObject({ purgedAt: 500, cover: { id: 'cover-1' } })
  })

  it('clears the picture a replaced cover left behind', async () => {
    const cloud = new FakeCloud()
    const { store, bucket, covers } = fakes()
    bucket.set('a/cover-1', new Blob(['old']))
    store.set('cover-2', new Blob(['new']))
    cloud.put(withCover('a', 'cover-2'))
    const h = harness(cloud, { songs: [withCover('a', 'cover-2')] }, covers)

    await h.engine.sync('full')

    expect(bucket.has('a/cover-2')).toBe(true)
    expect(bucket.has('a/cover-1')).toBe(false)
  })

  it('keeps the art of a trashed song and of a song it has not seen', async () => {
    const cloud = new FakeCloud()
    const { bucket, covers } = fakes()
    bucket.set('a/cover-1', new Blob(['trashed']))
    bucket.set('stranger/cover-9', new Blob(['theirs']))
    // Trash is restorable, and the second folder may be a collaborator's song
    // that this device simply has not pulled yet.
    cloud.put(
      song('a', 100, {
        deletedAt: 100,
        cover: { id: 'cover-1', type: 'image/jpeg' },
      }),
    )
    const h = harness(cloud, {}, covers)

    await h.engine.sync('full')

    expect(bucket.has('a/cover-1')).toBe(true)
    expect(bucket.has('stranger/cover-9')).toBe(true)
  })

  it('keeps the lyrics synced when the bucket refuses to clear an image', async () => {
    const cloud = new FakeCloud()
    const { bucket, covers } = fakes()
    covers.remove = async () => {
      throw new Error('new row violates row-level security policy')
    }
    bucket.set('a/cover-1', new Blob(['art']))
    cloud.put({ ...withCover('a', 'cover-1', 900), purgedAt: 900 })
    const h = harness(cloud, {}, covers)

    await h.engine.sync('full')

    expect(h.statuses.at(-1)).toBe('synced')
    expect(h.errors.at(-1)).toBeNull()
  })
})

describe('take audio', () => {
  const withTake = (id: string, takeId: string, updatedAt = 100): Song =>
    song(id, updatedAt, {
      takes: [{ id: takeId, name: 'Take 1', duration: 9000, createdAt: 1 }],
    })

  const withLineTake = (id: string, takeId: string, updatedAt = 100): Song =>
    song(id, updatedAt, {
      sections: [
        {
          id: 'sec-1',
          kind: 'verse',
          title: 'Verse 1',
          target: 4,
          lines: [
            {
              id: 'line-1',
              text: 'a bar',
              drafts: [],
              takes: [{ id: takeId, name: 'Take 01', duration: 4000, createdAt: 1 }],
            },
          ],
        },
      ],
    })

  function fakes() {
    const store = new Map<string, Blob>()
    const bucket = new Map<string, Blob>()
    const marked = new Set<string>()
    const uploads: string[] = []
    const sends: string[] = []
    const sending = new Set<string>()
    const failed = new Map<string, { attempts: number; parked: boolean }>()
    const takes: TakeSyncDeps = {
      read: async (id) => store.get(id) ?? null,
      write: async (id, blob) => {
        store.set(id, blob)
      },
      upload: async (_client, doc, id, blob) => {
        uploads.push(`${doc.id}/${id}`)
        bucket.set(`${doc.id}/${id}`, blob)
      },
      download: async (_client, doc, id) => bucket.get(`${doc.id}/${id}`) ?? null,
      list: async () => [...bucket.keys()],
      remove: async (_client, paths) => {
        for (const path of paths) bucket.delete(path)
      },
      isKnown: (id) => marked.has(id),
      remember: (id) => {
        marked.add(id)
        failed.delete(id)
      },
      begin: (id) => {
        sending.add(id)
        sends.push(id)
      },
      end: (id) => sending.delete(id),
      // Mirrors the booth's record: two failures park a take until a retry.
      fail: (id) => {
        const attempts = (failed.get(id)?.attempts ?? 0) + 1
        failed.set(id, { attempts, parked: attempts >= 2 })
      },
      blocked: (id) => failed.get(id)?.parked === true,
    }
    return { store, bucket, marked, uploads, sends, sending, failed, takes }
  }

  it('copies a local take up and does not send it again next visit', async () => {
    const cloud = new FakeCloud()
    const { store, bucket, marked, uploads, takes } = fakes()
    const blob = new Blob(['song'], { type: 'audio/wav' })
    store.set('take-1', blob)

    await harness(cloud, { songs: [withTake('a', 'take-1')] }, undefined, takes).engine.sync('full')
    expect(bucket.get('a/take-1')).toBe(blob)

    // A reload starts a fresh engine in the same browser; the mark is what keeps
    // a large take from going up again on every page load.
    await harness(cloud, { songs: [withTake('a', 'take-1')] }, undefined, takes).engine.sync('full')
    expect(uploads).toEqual(['a/take-1'])
    expect(marked.has('take-1')).toBe(true)
  })

  it('copies a per-bar take up with the song, and clears it when the song is purged', async () => {
    const cloud = new FakeCloud()
    const { store, bucket, marked, takes } = fakes()
    store.set('line-take', new Blob(['bar'], { type: 'audio/wav' }))
    const h = harness(cloud, { songs: [withLineTake('a', 'line-take')] }, undefined, takes)

    await h.engine.sync('full')

    expect(bucket.has('a/line-take')).toBe(true)
    expect(marked.has('line-take')).toBe(true)

    h.setState({
      ...h.getState(),
      songs: [{ ...withLineTake('a', 'line-take', 500), purgedAt: 500 }],
    })
    await h.engine.sync('push')

    expect(bucket.has('a/line-take')).toBe(false)
  })

  it('leaves audio that only the account holds for play to fetch', async () => {
    const cloud = new FakeCloud()
    const { store, bucket, takes } = fakes()
    const blob = new Blob(['theirs'], { type: 'audio/wav' })
    cloud.put(withTake('shared', 'take-9'))
    bucket.set('shared/take-9', blob)
    const h = harness(cloud, {}, undefined, takes)

    await h.engine.sync('full')

    // The song came down, but the audio waits until someone presses play.
    expect(h.getState().songs.map((s) => s.id)).toContain('shared')
    expect(store.has('take-9')).toBe(false)
  })

  it('reports each send as it happens and parks a take that keeps failing', async () => {
    const cloud = new FakeCloud()
    const { store, sends, failed, takes } = fakes()
    takes.upload = async () => {
      throw new Error('Failed to fetch')
    }
    store.set('take-4', new Blob(['song']))
    const h = harness(cloud, { songs: [withTake('a', 'take-4')] }, undefined, takes)

    await h.engine.sync('full')
    expect(sends).toEqual(['take-4'])
    expect(failed.get('take-4')).toMatchObject({ attempts: 1, parked: false })

    // The backoff would normally space the tries a minute apart; retryFile is
    // what a later poll effectively crosses, and the second failure parks it.
    h.engine.retryFile('take-4')
    await h.engine.sync('full')
    expect(failed.get('take-4')).toMatchObject({ attempts: 2, parked: true })

    // From here no pass touches the audio again, however many arrive.
    h.engine.retryFile('take-4')
    await h.engine.sync('full')
    h.engine.retryFile('take-4')
    await h.engine.sync('full')
    expect(sends).toEqual(['take-4', 'take-4'])
    expect(failed.get('take-4')?.attempts).toBe(2)
  })

  it('sends a parked take again once the booth asks for a retry', async () => {
    const cloud = new FakeCloud()
    const { store, bucket, marked, failed, takes } = fakes()
    let refuse = true
    takes.upload = async (_client, doc, id, blob) => {
      if (refuse) throw new Error('Failed to fetch')
      bucket.set(`${doc.id}/${id}`, blob)
    }
    store.set('take-5', new Blob(['song']))
    const h = harness(cloud, { songs: [withTake('a', 'take-5')] }, undefined, takes)

    await h.engine.sync('full')
    h.engine.retryFile('take-5')
    await h.engine.sync('full')
    expect(failed.get('take-5')?.parked).toBe(true)

    // What Retry now does: forget the failure, clear the backoff, sync again.
    refuse = false
    failed.delete('take-5')
    h.engine.retryFile('take-5')
    await h.engine.sync('full')

    expect(bucket.has('a/take-5')).toBe(true)
    expect(marked.has('take-5')).toBe(true)
    expect(failed.has('take-5')).toBe(false)
  })

  it('keeps the lyrics synced when the audio cannot be stored', async () => {
    const cloud = new FakeCloud()
    const { store, takes } = fakes()
    takes.upload = async () => {
      throw new Error('new row violates row-level security policy')
    }
    store.set('take-2', new Blob(['song']))
    const h = harness(cloud, { songs: [withTake('a', 'take-2')] }, undefined, takes)

    await h.engine.sync('full')

    expect(h.statuses.at(-1)).toBe('synced')
    expect(h.errors.at(-1)).toBeNull()
  })

  it('names the migration when take audio has nowhere to go', async () => {
    const cloud = new FakeCloud()
    const { store, takes } = fakes()
    takes.upload = async () => {
      throw { statusCode: 400, message: 'Bucket not found' }
    }
    store.set('take-3', new Blob(['song']))
    const h = harness(cloud, { songs: [withTake('a', 'take-3')] }, undefined, takes)

    await h.engine.sync('full')

    expect(h.errors.at(-1)).toContain('0006_take_audio.sql')
  })

  it('clears the audio of a song purged here', async () => {
    const cloud = new FakeCloud()
    const { store, bucket, takes } = fakes()
    store.set('take-1', new Blob(['song']))
    const h = harness(cloud, { songs: [withTake('a', 'take-1')] }, undefined, takes)
    await h.engine.sync('full')
    expect(bucket.has('a/take-1')).toBe(true)

    h.setState({
      ...h.getState(),
      songs: [{ ...withTake('a', 'take-1', 500), purgedAt: 500 }],
    })
    await h.engine.sync('push')

    expect(bucket.has('a/take-1')).toBe(false)
  })
})

describe('beat audio', () => {
  const withBeatFile = (id: string, beatId: string, updatedAt = 100): Song =>
    song(id, updatedAt, {
      beat: { provider: 'file', file: { id: beatId, name: 'beat.mp3', type: 'audio/mpeg' } },
    })

  function fakes() {
    const store = new Map<string, Blob>()
    const bucket = new Map<string, Blob>()
    const marked = new Set<string>()
    const uploads: string[] = []
    const beats: BeatSyncDeps = {
      read: async (id) => store.get(id) ?? null,
      write: async (id, blob) => {
        store.set(id, blob)
      },
      upload: async (_client, doc, id, blob) => {
        uploads.push(`${doc.id}/${id}`)
        bucket.set(`${doc.id}/${id}`, blob)
      },
      download: async (_client, doc, id) => bucket.get(`${doc.id}/${id}`) ?? null,
      list: async () => [...bucket.keys()],
      remove: async (_client, paths) => {
        for (const path of paths) bucket.delete(path)
      },
      isKnown: (id) => marked.has(id),
      remember: (id) => marked.add(id),
    }
    return { store, bucket, marked, uploads, beats }
  }

  it('copies a beat file up once and does not send it again next visit', async () => {
    const cloud = new FakeCloud()
    const { store, bucket, marked, uploads, beats } = fakes()
    const blob = new Blob(['beat'], { type: 'audio/mpeg' })
    store.set('beat-1', blob)

    await harness(cloud, { songs: [withBeatFile('a', 'beat-1')] }, undefined, undefined, beats)
      .engine.sync('full')
    expect(bucket.get('a/beat-1')).toBe(blob)

    // A reload builds a fresh engine in the same browser; only the mark keeps the
    // audio from going up again on every visit.
    await harness(cloud, { songs: [withBeatFile('a', 'beat-1')] }, undefined, undefined, beats)
      .engine.sync('full')
    expect(uploads).toEqual(['a/beat-1'])
    expect(marked.has('beat-1')).toBe(true)
  })

  it('brings down a beat that only the account holds', async () => {
    const cloud = new FakeCloud()
    const { store, bucket, marked, uploads, beats } = fakes()
    const blob = new Blob(['theirs'], { type: 'audio/mpeg' })
    bucket.set('shared/beat-9', blob)
    cloud.put(withBeatFile('shared', 'beat-9'))
    const h = harness(cloud, {}, undefined, undefined, beats)

    await h.engine.sync('full')

    // The song comes down with the beat's id and the audio comes with it, so the
    // song plays offline here before anyone presses play.
    expect(h.getState().songs[0]?.beat?.file?.id).toBe('beat-9')
    expect(store.get('beat-9')).toBe(blob)
    // The account demonstrably holds this audio, so a later visit must not send
    // the same megabytes back up.
    expect(marked.has('beat-9')).toBe(true)

    await harness(cloud, { songs: [withBeatFile('shared', 'beat-9')] }, undefined, undefined, beats)
      .engine.sync('full')
    expect(uploads).toEqual([])
  })

  it('does not touch the bucket for a linked beat', async () => {
    const cloud = new FakeCloud()
    const { uploads, beats } = fakes()
    const linked = song('a', 100, {
      beat: { provider: 'youtube', url: 'https://www.youtube.com/watch?v=abc' },
    })

    await harness(cloud, { songs: [linked] }, undefined, undefined, beats).engine.sync('full')

    expect(uploads).toEqual([])
  })

  it('clears the beat audio of a song purged here', async () => {
    const cloud = new FakeCloud()
    const { store, bucket, beats } = fakes()
    store.set('beat-1', new Blob(['beat']))
    const h = harness(cloud, { songs: [withBeatFile('a', 'beat-1')] }, undefined, undefined, beats)
    await h.engine.sync('full')
    expect(bucket.has('a/beat-1')).toBe(true)

    h.setState({
      ...h.getState(),
      songs: [{ ...withBeatFile('a', 'beat-1', 500), purgedAt: 500 }],
    })
    await h.engine.sync('push')

    expect(bucket.has('a/beat-1')).toBe(false)
  })

  it('names the migration when beat audio has nowhere to go', async () => {
    const cloud = new FakeCloud()
    const { store, beats } = fakes()
    beats.upload = async () => {
      throw { statusCode: 400, message: 'Bucket not found' }
    }
    store.set('beat-1', new Blob(['beat']))
    const h = harness(cloud, { songs: [withBeatFile('a', 'beat-1')] }, undefined, undefined, beats)

    await h.engine.sync('full')

    expect(h.errors.at(-1)).toContain('0019_beat_audio.sql')
  })

  it('names a beat that cannot be sent, parks it, and sends it again after a retry', async () => {
    const cloud = new FakeCloud()
    const { store, bucket, beats } = fakes()
    const send = beats.upload
    const failures: string[] = []
    let parked = false
    beats.upload = async () => {
      throw new TypeError('Failed to fetch')
    }
    beats.fail = (id, error) => {
      failures.push(`${id}:${(error as Error).message}`)
    }
    beats.blocked = () => parked
    store.set('beat-1', new Blob(['beat']))
    const h = harness(cloud, { songs: [withBeatFile('a', 'beat-1')] }, undefined, undefined, beats)

    await h.engine.sync('full')
    expect(failures).toEqual(['beat-1:Failed to fetch'])

    // Parked: no later pass touches the audio until Retry lifts it.
    parked = true
    h.engine.retryFile('beat-1')
    await h.engine.sync('full')
    expect(failures).toHaveLength(1)

    // What Retry does: clear the park, clear the backoff, send once more.
    parked = false
    beats.upload = send
    h.engine.retryFile('beat-1')
    await h.engine.sync('full')
    expect(bucket.has('a/beat-1')).toBe(true)
  })
})
