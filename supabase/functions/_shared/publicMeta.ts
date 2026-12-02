/**
 * Text and addresses for the `song-page` Edge Function's link previews. Pure
 * string work on purpose: the function imports it with Deno and the tests import
 * it with Vite, so it must have no platform APIs.
 */

export interface PreviewSong {
  title?: unknown
  artist?: unknown
  sections?: unknown
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** The opening lines of the song, in order, skipping blank ones. */
export function firstLines(song: PreviewSong, limit = 2): string[] {
  const sections = Array.isArray(song.sections) ? song.sections : []
  const found: string[] = []
  for (const section of sections) {
    if (!section || typeof section !== 'object') continue
    const lines = (section as { lines?: unknown }).lines
    if (!Array.isArray(lines)) continue
    for (const line of lines) {
      if (!line || typeof line !== 'object') continue
      const body = text((line as { text?: unknown }).text)
      if (body) found.push(body)
      if (found.length >= limit) return found
    }
  }
  return found
}

function clip(value: string, max: number): string {
  if (value.length <= max) return value
  const cut = value.slice(0, max - 1)
  return `${cut.replace(/[\s,;:—–-]+$/, '')}…`
}

/**
 * One or two lines of the song, credited when the writer gave an artist name.
 * Kept under `max` because chat clients truncate around 200 characters.
 */
export function describeSong(song: PreviewSong, max = 180): string {
  const title = text(song.title) || 'Untitled song'
  const artist = text(song.artist)
  const by = artist ? ` by ${artist}` : ''
  const lines = firstLines(song, 2)
  const description = lines.length
    ? `${lines.join(' / ')} — lyrics${by} on Flowstate.`
    : `${title}${by} — read the lyrics on Flowstate.`
  return clip(description, max)
}

/* ----------------------------- preview card ------------------------------ */

/**
 * A published song's card lives at `<slug>.png` in this public bucket. The name
 * is the whole path because the Edge Function only ever learns the slug: the
 * uploader writes here and the page reads the same address back.
 */
export const SHARE_CARD_BUCKET = 'share'

export function shareCardPath(slug: string): string {
  return `${slug}.png`
}

/** The public Storage address of a song's card, for an `og:image` tag. */
export function shareCardUrl(projectUrl: string, slug: string): string {
  return `${projectUrl.replace(/\/+$/, '')}/storage/v1/object/public/${SHARE_CARD_BUCKET}/${encodeURIComponent(shareCardPath(slug))}`
}

export interface PreviewInvite {
  title?: unknown
  artist?: unknown
  /** 'editor' or 'viewer'; anything else falls back to neutral copy. */
  role?: unknown
}

/**
 * A pasted invite names the song and the access it grants, never its lyrics: the
 * page is a door, and the token that opens it is a capability the chat client
 * does not need to quote. A read-only link must not promise writing, so an
 * unrecognized role asks the reader to join without saying what they will get.
 */
export function describeInvite(invite: PreviewInvite, max = 180): string {
  const title = text(invite.title) || 'Untitled song'
  const artist = text(invite.artist)
  const named = artist ? `${title} by ${artist}` : title
  const role = text(invite.role)
  const invitation =
    role === 'editor'
      ? 'an invitation to write on Flowstate.'
      : role === 'viewer'
        ? 'an invitation to read this song on Flowstate.'
        : 'an invitation to join this song on Flowstate.'
  return clip(`${named} — ${invitation}`, max)
}

/** Everything interpolated into the function's HTML goes through here. */
export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}
