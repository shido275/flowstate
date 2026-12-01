import type { RhymeSource } from '../types'

/**
 * The rhyme libraries the writer can point the Rhymes tab at. `builtin` is the
 * dictionary in the bundle (English, offline, instant); the rest are sites that
 * keep a longer list, and `custom` is any address of the writer's own — which is
 * how a non-English rhyme or dictionary site gets in.
 */
export interface RhymeSourceOption {
  id: RhymeSource
  label: string
  /** One line shown in the word drawer, so the choice reads there too. */
  note: string
  /** Absent for the built-in dictionary and for a custom address. */
  url?: (word: string) => string
}

export const RHYME_SOURCES: RhymeSourceOption[] = [
  {
    id: 'builtin',
    label: 'Built-in dictionary',
    note: 'Offline English rhymes, straight from the pronunciation dictionary.',
  },
  {
    id: 'rhymezone',
    label: 'RhymeZone',
    note: 'RhymeZone’s page for the word, with near rhymes and phrases.',
    url: (word) =>
      `https://www.rhymezone.com/r/rhyme.cgi?Word=${encodeURIComponent(word)}&typeofrhyme=perfect`,
  },
  {
    id: 'rhymebrain',
    label: 'RhymeBrain',
    note: 'RhymeBrain’s page for the word; its own menu switches language.',
    url: (word) => `https://rhymebrain.com/en/What_rhymes_with_${encodeURIComponent(word)}.html`,
  },
  {
    id: 'custom',
    label: 'Custom site',
    note: 'Any rhyme or dictionary site: the word goes wherever {word} is.',
  },
]

/** Stands in for the word inside a custom address. */
export const RHYME_WORD_TOKEN = '{word}'

export function rhymeSourceOption(id: RhymeSource): RhymeSourceOption {
  return RHYME_SOURCES.find((source) => source.id === id) ?? RHYME_SOURCES[0]
}

/** An address can be used only when it is http(s) and carries the word token. */
export function isRhymeTemplate(template: string): boolean {
  const trimmed = template.trim()
  return /^https?:\/\/\S+$/i.test(trimmed) && trimmed.includes(RHYME_WORD_TOKEN)
}

/**
 * The page to open for `word`, or null for the built-in dictionary and for a
 * custom address that cannot hold a word. The word is encoded, so apostrophes,
 * accents and non-Latin scripts survive the trip into the address.
 */
export function rhymeLookupUrl(id: RhymeSource, template: string, word: string): string | null {
  const clean = word.trim()
  if (!clean) return null
  const source = rhymeSourceOption(id)
  if (source.id === 'builtin') return null
  if (source.id === 'custom') {
    if (!isRhymeTemplate(template)) return null
    return template.trim().split(RHYME_WORD_TOKEN).join(encodeURIComponent(clean))
  }
  return source.url?.(clean) ?? null
}
