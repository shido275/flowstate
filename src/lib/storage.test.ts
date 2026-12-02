import { describe, expect, it } from 'vitest'
import type { Song } from '../types'
import { newSong } from '../types'
import {
  forgetDownloadedTake,
  markTakeDownloaded,
  normalizeSong,
  parseState,
  takeDownloaded,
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
