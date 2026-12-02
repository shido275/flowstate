import { describe, expect, it } from 'vitest'
import {
  describeInvite,
  describeSong,
  escapeHtml,
  firstLines,
  shareCardPath,
  shareCardUrl,
} from '../../../supabase/functions/_shared/publicMeta'
import { songPageUrl } from './sharing'

const song = {
  title: 'Night Bus',
  artist: 'Shido',
  sections: [
    { title: 'Verse 1', lines: [{ text: '' }, { text: 'Last bus home, window full of rain' }] },
    { title: 'Hook', lines: [{ text: 'Night bus, night bus, carry me slow' }, { text: 'Past the corners' }] },
  ],
}

describe('link preview text', () => {
  it('quotes the opening lines and credits the writer', () => {
    expect(describeSong(song)).toBe(
      'Last bus home, window full of rain / Night bus, night bus, carry me slow — lyrics by Shido on Flowstate.',
    )
  })

  it('falls back to the title when the song has no lyrics yet', () => {
    expect(describeSong({ title: 'Night Bus' })).toBe(
      'Night Bus — read the lyrics on Flowstate.',
    )
    expect(describeSong({})).toBe('Untitled song — read the lyrics on Flowstate.')
  })

  it('stays inside the length a chat client shows', () => {
    const long = {
      title: 'Long',
      sections: [{ lines: [{ text: 'a'.repeat(400) }] }],
    }
    const description = describeSong(long)
    expect(description.length).toBeLessThanOrEqual(180)
    expect(description.endsWith('…')).toBe(true)
  })

  it('reads lines in order and skips blanks', () => {
    expect(firstLines(song, 3)).toEqual([
      'Last bus home, window full of rain',
      'Night bus, night bus, carry me slow',
      'Past the corners',
    ])
  })

  it('escapes everything it puts in the page', () => {
    expect(escapeHtml(`<b>"O'Neil" & co</b>`)).toBe(
      '&lt;b&gt;&quot;O&#39;Neil&quot; &amp; co&lt;/b&gt;',
    )
  })
})

describe('public share address', () => {
  it('builds the preview page under the deployed function', () => {
    expect(songPageUrl('https://abcd.supabase.co/functions/v1/song-page', 'a1b2c3')).toBe(
      'https://abcd.supabase.co/functions/v1/song-page/a1b2c3',
    )
    expect(songPageUrl('https://abcd.supabase.co/functions/v1/song-page/', 'a1b2c3')).toBe(
      'https://abcd.supabase.co/functions/v1/song-page/a1b2c3',
    )
  })

  it('encodes a slug rather than trusting it', () => {
    expect(songPageUrl('https://x.test/functions/v1/song-page', 'a b/c')).toBe(
      'https://x.test/functions/v1/song-page/a%20b%2Fc',
    )
  })
})

describe('invite preview', () => {
  it('names the song and the access the link grants', () => {
    expect(describeInvite({ title: 'Night Bus', artist: 'Shido', role: 'editor' })).toBe(
      'Night Bus by Shido — an invitation to write on Flowstate.',
    )
    expect(describeInvite({ title: 'Night Bus', role: 'viewer' })).toBe(
      'Night Bus — an invitation to read this song on Flowstate.',
    )
  })

  it('never promises editing when the role is missing or unknown', () => {
    expect(describeInvite({ title: 'Night Bus', artist: 'Shido' })).toBe(
      'Night Bus by Shido — an invitation to join this song on Flowstate.',
    )
    expect(describeInvite({ title: 'Night Bus', role: 'some-new-role' })).toBe(
      'Night Bus — an invitation to join this song on Flowstate.',
    )
  })

  it('never quotes the lyrics or the token in the description', () => {
    const invite = { title: 'Night Bus', artist: 'Shido', token: 'abcdef0123456789' }
    expect(describeInvite(invite)).not.toContain('abcdef0123456789')
  })

  it('stays inside the length a chat client shows', () => {
    const description = describeInvite({ title: 'a'.repeat(400) })
    expect(description.length).toBeLessThanOrEqual(180)
    expect(description.endsWith('…')).toBe(true)
  })

})

describe('per-song preview card', () => {
  it('names the card after the slug', () => {
    expect(shareCardPath('a1b2c3d4e5f60718')).toBe('a1b2c3d4e5f60718.png')
  })

  it('builds the public storage address from the project origin', () => {
    expect(shareCardUrl('https://abcd.supabase.co', 'a1b2c3')).toBe(
      'https://abcd.supabase.co/storage/v1/object/public/share/a1b2c3.png',
    )
    expect(shareCardUrl('https://abcd.supabase.co/', 'a1b2c3')).toBe(
      'https://abcd.supabase.co/storage/v1/object/public/share/a1b2c3.png',
    )
  })

  it('encodes the slug rather than trusting it', () => {
    expect(shareCardUrl('https://x.test', 'a b/c')).toBe(
      'https://x.test/storage/v1/object/public/share/a%20b%2Fc.png',
    )
  })
})
