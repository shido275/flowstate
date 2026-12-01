import { describe, expect, it } from 'vitest'
import {
  BEAT_PROVIDERS, beatAddress, beatProviderLabel, readBeatLink, readSongBeat, youtubeId,
} from './beatSources'

describe('beat sources', () => {
  it('names every provider', () => {
    expect(BEAT_PROVIDERS.map((p) => p.id)).toEqual([
      'youtube', 'beatstars', 'airbit', 'soundcloud', 'traktrain', 'file',
    ])
    expect(beatProviderLabel('beatstars')).toBe('BeatStars')
  })

  it('gives a bare address an https scheme', () => {
    expect(readBeatLink('soundcloud', 'soundcloud.com/artist/beat')).toEqual({
      url: 'https://soundcloud.com/artist/beat',
    })
  })

  it('keeps the address on the provider it was chosen for', () => {
    expect(readBeatLink('youtube', 'https://www.beatstars.com/beat/x')).toEqual({
      error: 'That is not a YouTube address.',
    })
    expect(readBeatLink('airbit', 'https://airbit.com/beat/1')).toEqual({
      url: 'https://airbit.com/beat/1',
    })
    expect(readBeatLink('traktrain', 'https://beats.traktrain.com/x')).toEqual({
      url: 'https://beats.traktrain.com/x',
    })
  })

  it('refuses an empty, malformed or non-web address', () => {
    expect(readBeatLink('youtube', '   ')).toEqual({ error: 'Paste the address of the beat.' })
    expect(readBeatLink('youtube', 'https://')).toEqual({ error: 'That does not look like an address.' })
    expect(readBeatLink('youtube', 'javascript:alert(1)')).toEqual({
      error: 'Only http and https addresses can be linked.',
    })
  })

  it('does not link a file beat', () => {
    expect(readBeatLink('file', 'https://youtube.com/watch?v=abc')).toEqual({
      error: 'Audio file beats are kept on this device, not linked.',
    })
  })

  it('reads a YouTube id from every shape of address', () => {
    expect(youtubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ')
    expect(youtubeId('https://youtu.be/dQw4w9WgXcQ?t=30')).toBe('dQw4w9WgXcQ')
    expect(youtubeId('https://www.youtube.com/shorts/abc123')).toBe('abc123')
    expect(youtubeId('https://www.youtube.com/embed/xyz')).toBe('xyz')
    expect(youtubeId('https://soundcloud.com/x/y')).toBeNull()
    expect(youtubeId('not an address')).toBeNull()
  })

  it('has no address for a file beat', () => {
    expect(beatAddress({ provider: 'youtube', url: 'https://youtu.be/x' })).toBe('https://youtu.be/x')
    expect(beatAddress({ provider: 'file', file: { id: 'a', name: 'b.mp3', type: 'audio/mpeg' } })).toBeNull()
    expect(beatAddress(undefined)).toBeNull()
  })

  it('drops a beat that no longer makes sense', () => {
    expect(readSongBeat(null)).toBeUndefined()
    expect(readSongBeat({ provider: 'napster', url: 'https://x.test' })).toBeUndefined()
    expect(readSongBeat({ provider: 'file' })).toBeUndefined()
    expect(readSongBeat({ provider: 'youtube' })).toBeUndefined()
    expect(readSongBeat({ provider: 'soundcloud', url: 'https://soundcloud.com/a/b' })).toEqual({
      provider: 'soundcloud',
      url: 'https://soundcloud.com/a/b',
    })
    expect(readSongBeat({ provider: 'file', file: { id: 'f1' } })).toEqual({
      provider: 'file',
      file: { id: 'f1', name: 'Beat', type: 'audio/mpeg' },
    })
  })
})
