import { loadSupabase } from './client'

export interface PublicLine {
  text: string
}

export interface PublicSection {
  kind: string
  title: string
  lines: PublicLine[]
}

/** Only what the public page draws: no ids, no takes, no beat file. */
export interface PublicSongDoc {
  title: string
  artist: string | null
  producer: string | null
  genre: string | null
  bpm: number | null
  key: string | null
  sections: PublicSection[]
}

export type PublicSongResult =
  | { kind: 'ok'; song: PublicSongDoc }
  | { kind: 'missing' }
  | { kind: 'unconfigured' }
  | { kind: 'error'; message: string }

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

function normalize(raw: unknown): PublicSongDoc | null {
  if (!raw || typeof raw !== 'object') return null
  const doc = raw as Record<string, unknown>
  const sections = Array.isArray(doc.sections)
    ? doc.sections.flatMap((value): PublicSection[] => {
        if (!value || typeof value !== 'object') return []
        const section = value as Record<string, unknown>
        const lines = Array.isArray(section.lines)
          ? section.lines.flatMap((line): PublicLine[] => {
              if (!line || typeof line !== 'object') return []
              const body = text((line as Record<string, unknown>).text)
              return body ? [{ text: body }] : []
            })
          : []
        return [
          {
            kind: text(section.kind) ?? 'verse',
            title: text(section.title) ?? '',
            lines,
          },
        ]
      })
    : []
  const title = text(doc.title)
  if (!title && sections.length === 0) return null
  return {
    title: title ?? 'Untitled song',
    artist: text(doc.artist),
    producer: text(doc.producer),
    genre: text(doc.genre),
    bpm: typeof doc.bpm === 'number' && Number.isFinite(doc.bpm) ? doc.bpm : null,
    key: text(doc.key),
    sections,
  }
}

/**
 * Read a published song without a session. The SDK is loaded on demand, exactly
 * as it is for sync, and the only call made is the whitelisted RPC.
 */
export async function fetchPublicSong(slug: string): Promise<PublicSongResult> {
  const client = await loadSupabase()
  if (!client) return { kind: 'unconfigured' }
  const { data, error } = await client.rpc('public_song', { p_slug: slug })
  if (error) {
    return {
      kind: 'error',
      message: 'That link could not be opened. Check your connection and try again.',
    }
  }
  if (data == null) return { kind: 'missing' }
  const song = normalize(data)
  return song ? { kind: 'ok', song } : { kind: 'missing' }
}
