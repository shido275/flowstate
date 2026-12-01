import { describe, expect, it } from 'vitest'
import {
  RHYME_SOURCES, RHYME_WORD_TOKEN, isRhymeTemplate, rhymeLookupUrl, rhymeSourceOption,
} from './rhymeSites'

describe('rhyme sources', () => {
  it('starts on the built-in dictionary', () => {
    expect(RHYME_SOURCES[0].id).toBe('builtin')
    expect(rhymeSourceOption('builtin').url).toBeUndefined()
  })

  it('falls back to the built-in dictionary for an unknown choice', () => {
    expect(rhymeSourceOption('nonsense' as never).id).toBe('builtin')
    expect(rhymeLookupUrl('nonsense' as never, '', 'flow')).toBeNull()
  })

  it('gives every preset site an https page that carries the word', () => {
    for (const source of RHYME_SOURCES.filter((entry) => entry.url)) {
      const url = rhymeLookupUrl(source.id, '', 'flow')
      expect(url).toMatch(/^https:\/\//)
      expect(url).toContain('flow')
    }
  })

  it('encodes the word for the address', () => {
    expect(rhymeLookupUrl('rhymezone', '', 'don’t')).toContain('don%E2%80%99t')
    expect(rhymeLookupUrl('rhymebrain', '', 'Café')).toContain('Caf%C3%A9')
  })

  it('leaves the built-in dictionary with nothing to open', () => {
    expect(rhymeLookupUrl('builtin', 'https://example.com/{word}', 'flow')).toBeNull()
  })

  it('fills every word token in a custom address', () => {
    expect(
      rhymeLookupUrl('custom', 'https://de.wiktionary.org/wiki/{word}?q={word}', 'Haus'),
    ).toBe('https://de.wiktionary.org/wiki/Haus?q=Haus')
  })

  it('refuses a custom address that cannot hold a word', () => {
    expect(isRhymeTemplate('https://example.com/rhymes')).toBe(false)
    expect(rhymeLookupUrl('custom', 'https://example.com/rhymes', 'flow')).toBeNull()
    expect(isRhymeTemplate('ftp://example.com/{word}')).toBe(false)
    expect(rhymeLookupUrl('custom', 'javascript:alert({word})', 'flow')).toBeNull()
    expect(rhymeLookupUrl('custom', '   ', 'flow')).toBeNull()
  })

  it('trims the template it builds from', () => {
    expect(rhymeLookupUrl('custom', `  https://example.com/${RHYME_WORD_TOKEN}  `, 'flow')).toBe(
      'https://example.com/flow',
    )
  })

  it('has nothing to look up for an empty word', () => {
    expect(rhymeLookupUrl('rhymezone', '', '   ')).toBeNull()
  })
})
