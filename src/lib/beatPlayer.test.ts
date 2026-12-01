import { describe, expect, it } from 'vitest'
import { beatEmbed, beatOrigin } from './beatPlayer'

describe('beat embed', () => {
  it('points YouTube at its own player', () => {
    const embed = beatEmbed({ provider: 'youtube', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' })
    expect(embed?.src).toBe(
      'https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=1&playsinline=1&rel=0',
    )
    expect(embed?.framed).toBeUndefined()
  })

  it('reads a short YouTube address too', () => {
    const embed = beatEmbed({ provider: 'youtube', url: 'https://youtu.be/dQw4w9WgXcQ?t=30' })
    expect(embed?.src).toContain('/embed/dQw4w9WgXcQ')
  })

  it('uses the SoundCloud widget with autoplay and the page address', () => {
    const page = 'https://soundcloud.com/artist/beat'
    const embed = beatEmbed({ provider: 'soundcloud', url: page })
    expect(embed?.src.startsWith('https://w.soundcloud.com/player/?')).toBe(true)
    const query = new URLSearchParams(embed!.src.split('?')[1])
    expect(query.get('url')).toBe(page)
    expect(query.get('auto_play')).toBe('true')
  })

  it('points BeatStars at its track player', () => {
    const embed = beatEmbed({
      provider: 'beatstars',
      url: 'https://www.beatstars.com/beat/free-heroes-villains-13576026?si=abc',
    })
    expect(embed?.src).toBe('https://www.beatstars.com/embed/track/?id=13576026')
    expect(embed?.framed).toBeUndefined()
  })

  it('frames the page for stores that only give sellers embed codes', () => {
    for (const provider of ['airbit', 'traktrain'] as const) {
      const url = `https://${provider}.com/artist/beat`
      const embed = beatEmbed({ provider, url })
      expect(embed).toEqual({ src: url, height: 300, framed: true })
    }
  })

  it('frames a BeatStars address without an id rather than guessing one', () => {
    const url = 'https://www.beatstars.com/beat/a-beat'
    expect(beatEmbed({ provider: 'beatstars', url })).toEqual({ src: url, height: 300, framed: true })
  })

  it('names the site whose player has to be reached', () => {
    expect(beatOrigin({ provider: 'youtube', url: 'https://youtu.be/abc123' })).toBe(
      'https://www.youtube.com',
    )
    expect(beatOrigin({ provider: 'soundcloud', url: 'https://soundcloud.com/x/y' })).toBe(
      'https://w.soundcloud.com',
    )
    expect(beatOrigin({ provider: 'file', file: { id: 'f', name: 'a.mp3', type: 'audio/mpeg' } })).toBeNull()
    expect(beatOrigin(undefined)).toBeNull()
  })

  it('has no player for files or no beat', () => {
    expect(beatEmbed({ provider: 'file', file: { id: 'f', name: 'a.mp3', type: 'audio/mpeg' } })).toBeNull()
    expect(beatEmbed(undefined)).toBeNull()
  })
})
