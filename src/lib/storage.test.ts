import { describe, expect, it } from 'vitest'
import type { Song } from '../types'
import { newSong } from '../types'
import {
  beatLocation,
  beatUploadFailure,
  beatUploadParked,
  beginBeatUpload,
  endBeatUpload,
  forgetDownloadedTake,
  markBeatUploaded,
  markCloudErased,
  markTakeDownloaded,
  markTakeUploaded,
  normalizeSong,
  parseState,
  recordBeatUploadFailure,
  takeDownloaded,
  takeLocation,
} from './storage'

/** Enough of localStorage for the marks, which never touch IndexedDB. */
function memoryStorage(): Storage {
  const store = new Map<string, string>()
  return {
    get length() {
      return store.size
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => [...store.keys()][index] ?? null,
    removeItem: (key: string) => {
      store.delete(key)
    },
    setItem: (key: string, value: string) => {
      store.set(key, value)
    },
  }
}

/** A song as it was saved before the field was renamed. */
const legacySong = (extra: Record<string, unknown> = {}) => ({
  id: 'old-song',
  title: 'Written last year',
  sections: [],
  takes: [],
  folder: 'Drafts',
  vibe: 'drill',
  bpm: 90,
  beatStyle: 'trap',
  topic: '',
  keywords: [],
  notes: 'keep this line',
  createdAt: 1,
  updatedAt: 1,
  ...extra,
})

describe('legacy saves', () => {
  it('folds a retired genre into a real one when an old browser save is loaded', () => {
    const state = parseState(JSON.stringify({ songs: [legacySong()] }))
    const song = state?.songs[0]
    expect(song?.genre).toBe('hiphop')
    expect(song?.notes).toBe('keep this line')
    expect(song && 'vibe' in (song as object)).toBe(false)
  })

  it('prefers genre when a song somehow carries both keys', () => {
    const both = { ...newSong({ title: 'Both' }), genre: 'melodic', vibe: 'trap' }
    expect(normalizeSong(both as Song & { vibe: string }).genre).toBe('rnb')
  })

  it('falls back to the default when the stored value is not a genre', () => {
    const state = parseState(JSON.stringify({ songs: [legacySong({ vibe: 'polka' })] }))
    expect(state?.songs[0].genre).toBe('hiphop')
  })

  it('still uses the old key when genre exists but holds nothing usable', () => {
    const state = parseState(JSON.stringify({ songs: [legacySong({ genre: '', vibe: 'melodic' })] }))
    expect(state?.songs[0].genre).toBe('rnb')
  })

  it('drops a group that was removed even when a save still lists it', () => {
    const state = parseState(
      JSON.stringify({ songs: [], folders: ['Drafts', 'Gone'], removedFolders: { Gone: 5 } }),
    )
    expect(state?.folders).toEqual(['Drafts'])
  })

  it('keeps a cover id whose type went missing, instead of dropping the art', () => {
    const song = normalizeSong({ ...newSong({ title: 'Art' }), cover: { id: 'cover-1' } } as Song)
    expect(song.cover).toEqual({ id: 'cover-1', type: 'image/jpeg' })
  })
})

describe('beat location', () => {
  it('reads a mark as the account, a failure as not sent, and neither as this device', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: memoryStorage(),
      configurable: true,
    })
    try {
      expect(beatLocation('beat-1')).toBe('device')
      beginBeatUpload('beat-1')
      expect(beatLocation('beat-1')).toBe('sending')
      endBeatUpload('beat-1')

      recordBeatUploadFailure('beat-1', 'the connection dropped', false)
      expect(beatLocation('beat-1')).toBe('failed')
      expect(beatUploadParked('beat-1')).toBe(false)
      // A second soft failure parks it: from there only Retry moves it again.
      recordBeatUploadFailure('beat-1', 'the connection dropped', false)
      expect(beatUploadParked('beat-1')).toBe(true)

      // Reaching the account is what ends the failure.
      markBeatUploaded('beat-1')
      expect(beatLocation('beat-1')).toBe('account')
      expect(beatUploadFailure('beat-1')).toBeNull()
    } finally {
      Reflect.deleteProperty(globalThis, 'localStorage')
    }
  })

  it('parks a refusal no retry can fix on its first attempt', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: memoryStorage(),
      configurable: true,
    })
    try {
      recordBeatUploadFailure('beat-2', 'the “beats” bucket isn’t set up yet', true)
      expect(beatUploadParked('beat-2')).toBe(true)
      expect(beatLocation('beat-2')).toBe('failed')
    } finally {
      Reflect.deleteProperty(globalThis, 'localStorage')
    }
  })
})

describe('downloaded take marks', () => {
  it('remembers a cached take as clearable, and forgets it when asked', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: memoryStorage(),
      configurable: true,
    })
    try {
      expect(takeDownloaded('take-1')).toBe(false)
      markTakeDownloaded('take-1')
      expect(takeDownloaded('take-1')).toBe(true)
      // A take recorded here is never marked, so Settings will not offer it.
      expect(takeDownloaded('take-recorded')).toBe(false)
      forgetDownloadedTake('take-1')
      expect(takeDownloaded('take-1')).toBe(false)
    } finally {
      Reflect.deleteProperty(globalThis, 'localStorage')
    }
  })
})

describe('take location', () => {
  /** A clean browser: this device, no marks, no erased account. */
  function browser(device = 'dev-this') {
    const storage = memoryStorage()
    Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })
    storage.setItem('flowstate.device.v1', device)
    return storage
  }

  const take = (id: string, device?: string) => ({
    id,
    name: id,
    duration: 1000,
    createdAt: 1,
    device,
  })

  it('believes the account listing over anything it had inferred', () => {
    browser()
    try {
      expect(takeLocation(take('a', 'dev-other'), new Set(['a']), new Set())).toBe('account')
      // The account listed the song and did not have this take, so it is not there.
      expect(takeLocation(take('b', 'dev-other'), new Set(['a']), new Set())).toBe('missing')
      expect(takeLocation(take('c', 'dev-other'), new Set(['a']), new Set(['c']))).toBe('device')
    } finally {
      Reflect.deleteProperty(globalThis, 'localStorage')
    }
  })

  it('stops calling a take from another device "in account" once the copy is erased', () => {
    browser()
    try {
      const other = take('a', 'dev-other')
      expect(takeLocation(other, null, new Set())).toBe('account')
      markCloudErased()
      expect(takeLocation(other, null, new Set())).toBe('missing')
      // A download that survived the erase is still playable here.
      expect(takeLocation(other, null, new Set(['a']))).toBe('device')
    } finally {
      Reflect.deleteProperty(globalThis, 'localStorage')
    }
  })

  it('takes an upload mark as proof when the account cannot be asked', () => {
    browser()
    try {
      expect(takeLocation(take('a', 'dev-this'), null, new Set())).toBe('missing')
      markTakeUploaded('a')
      expect(takeLocation(take('a', 'dev-this'), null, new Set())).toBe('account')
    } finally {
      Reflect.deleteProperty(globalThis, 'localStorage')
    }
  })

  it('reads a take recorded here as local only while its audio is here', () => {
    browser()
    try {
      const mine = take('a', 'dev-this')
      expect(takeLocation(mine, null, new Set(['a']))).toBe('device')
      expect(takeLocation(take('b', 'dev-this'), null, new Set())).toBe('missing')
    } finally {
      Reflect.deleteProperty(globalThis, 'localStorage')
    }
  })
})
