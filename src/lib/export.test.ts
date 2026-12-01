import { describe, expect, it } from 'vitest'
import {
  backupArt,
  backupJson,
  readBackup,
  songToJson,
  songToLrc,
  songToMarkdown,
  songToText,
} from './export'
import { blankLine, blankSection, emptyState, newSong } from '../types'

const song = newSong({
  title: 'Static',
  bpm: 120,
  sections: [
    {
      ...blankSection('verse', 'Verse 1'),
      lines: [blankLine('First bar'), blankLine('Second bar'), blankLine('')],
    },
  ],
})

describe('song exports', () => {
  it('writes plain text with section labels', () => {
    const text = songToText(song)
    expect(text).toContain('Static')
    expect(text).toContain('[VERSE 1]')
    expect(text).toContain('Second bar')
    expect(text).not.toContain('undefined')
  })

  it('writes markdown headings', () => {
    const markdown = songToMarkdown(song)
    expect(markdown).toContain('# Static')
    expect(markdown).toContain('## Verse 1')
    expect(markdown).toContain('First bar')
  })

  it('stamps LRC one bar apart at the song tempo', () => {
    const stamps = songToLrc(song).match(/\[\d{2}:\d{2}\.\d{2}\]/g) ?? []
    expect(stamps).toHaveLength(2)
    expect(stamps[0]).toBe('[00:00.00]')
    // 120 BPM: four beats is two seconds.
    expect(stamps[1]).toBe('[00:02.00]')
  })

  it('round-trips through the song JSON', () => {
    const parsed = JSON.parse(songToJson(song)) as { song: { id: string } }
    expect(parsed.song.id).toBe(song.id)
  })

  it('writes the renamed genre field and never the old one', () => {
    const json = songToJson(song)
    expect(json).toContain('"genre"')
    expect(json).not.toContain('"vibe"')
  })

  it('carries cover art beside the songs and reads the images back', async () => {
    const state = { ...emptyState(), songs: [{ ...song, cover: { id: 'cover-1', type: 'image/jpeg' } }] }
    const parsed = readBackup(backupJson(state, [{ id: 'cover-1', type: 'image/jpeg', data: 'YXJ0' }]))
    expect(parsed.state.songs[0].cover?.id).toBe('cover-1')
    const [restored] = backupArt(parsed)
    expect(restored.id).toBe('cover-1')
    expect(restored.blob.type).toBe('image/jpeg')
    expect(await restored.blob.text()).toBe('art')
  })

  it('reads a backup with no artwork and ignores broken entries', () => {
    const state = { ...emptyState(), songs: [song] }
    expect(readBackup(backupJson(state, [])).art).toEqual([])
    const junk = readBackup(JSON.stringify({ ...state, art: [{ id: 'x' }, null] }))
    expect(backupArt(junk)).toEqual([])
  })

  it('skips an image whose data is not base64 instead of losing the restore', () => {
    const state = { ...emptyState(), songs: [song] }
    const parsed = readBackup(
      JSON.stringify({
        ...state,
        art: [
          { id: 'broken', type: 'image/jpeg', data: 'not-base64!!' },
          { id: 'cover-2', type: 'image/png', data: 'YXJ0' },
        ],
      }),
    )
    expect(backupArt(parsed).map((entry) => entry.id)).toEqual(['cover-2'])
  })

  it('reads a backup written before the field was renamed', () => {
    const backup = {
      app: 'flowstate',
      songs: [
        {
          id: 'old', title: 'Old', sections: [], takes: [], folder: 'Drafts',
          vibe: 'drill', bpm: 90, beatStyle: 'trap', topic: '', keywords: [],
          notes: '', createdAt: 1, updatedAt: 1,
        },
      ],
    }
    const state = readBackup(JSON.stringify(backup)).state
    expect(state.songs[0].genre).toBe('hiphop')
  })
})
