import { beforeEach, describe, expect, it, vi } from 'vitest'
import { beatAudioFor } from './beatAudio'

/**
 * The beat lives in IndexedDB and in the account, so both are faked here: the
 * point of these tests is the decision between them, not either store.
 */
const fake = vi.hoisted(() => ({
  local: new Map<string, Blob>(),
  puts: [] as string[],
  marks: [] as string[],
  downloads: [] as string[],
  find: async (_client: unknown, _songId: string, _id: string): Promise<Blob | null> => null,
  signedIn: true,
}))

vi.mock('./storage', () => ({
  getBeatBlob: async (id: string) => fake.local.get(id) ?? null,
  putBeatBlob: async (id: string, blob: Blob) => {
    fake.puts.push(id)
    fake.local.set(id, blob)
  },
  markBeatUploaded: (id: string) => {
    fake.marks.push(id)
  },
}))

vi.mock('./cloud/client', () => ({
  cloudConfigured: true,
  loadSupabase: async () => ({
    auth: {
      getSession: async () => ({
        data: { session: fake.signedIn ? { user: { id: 'u-1' } } : null },
      }),
    },
  }),
}))

vi.mock('./cloud/beats', () => ({
  downloadBeatAudio: (client: unknown, songId: string, id: string) => {
    fake.downloads.push(`${songId}/${id}`)
    return fake.find(client, songId, id)
  },
}))

let objectUrls = 0
vi.stubGlobal('URL', {
  ...URL,
  createObjectURL: vi.fn(() => `blob:beat-${++objectUrls}`),
  revokeObjectURL: vi.fn(),
})
vi.stubGlobal(
  'Audio',
  class {
    src: string
    paused = true
    preload = ''
    loop = false
    constructor(src: string) {
      this.src = src
    }
    load() {}
    play() {
      this.paused = false
      return Promise.resolve()
    }
    pause() {
      this.paused = true
    }
    removeAttribute(name: string) {
      if (name === 'src') this.src = ''
    }
  },
)

beforeEach(() => {
  fake.local.clear()
  fake.puts = []
  fake.marks = []
  fake.downloads = []
  fake.find = async () => null
  fake.signedIn = true
})

describe('beatAudioFor', () => {
  it('fetches a beat this device lacks, caches it and remembers the upload', async () => {
    const blob = new Blob(['theirs'], { type: 'audio/mpeg' })
    fake.find = async () => blob

    const audio = await beatAudioFor('song-1', 'beat-account')

    expect(audio).not.toBeNull()
    expect(audio?.url).toMatch(/^blob:/)
    expect(fake.downloads).toEqual(['song-1/beat-account'])
    // The cache is what makes the next tap instant, on this device.
    expect(fake.puts).toEqual(['beat-account'])
    expect(fake.local.get('beat-account')).toBe(blob)
    // The audio came from the account, so the next sync pass must not send it.
    expect(fake.marks).toEqual(['beat-account'])
  })

  it('answers null when neither this device nor the account has the beat', async () => {
    await expect(beatAudioFor('song-1', 'beat-nowhere')).resolves.toBeNull()

    expect(fake.downloads).toEqual(['song-1/beat-nowhere'])
    expect(fake.puts).toEqual([])
    expect(fake.marks).toEqual([])
  })

  it('answers null, without throwing, when the fetch itself fails', async () => {
    fake.find = async () => {
      throw new Error('Failed to fetch')
    }

    await expect(beatAudioFor('song-1', 'beat-offline')).resolves.toBeNull()
    expect(fake.puts).toEqual([])
  })

  it('does not reach the account while signed out', async () => {
    fake.signedIn = false

    await expect(beatAudioFor('song-1', 'beat-signed-out')).resolves.toBeNull()
    expect(fake.downloads).toEqual([])
  })
})
