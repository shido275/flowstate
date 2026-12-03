import type { BeatProvider, SongBeat } from '../types'

/**
 * The places a beat can come from. A beat is part of the song, not of the app:
 * the link is kept with the lyrics, so opening the song months later still finds
 * the beat it was written to.
 */
export interface BeatProviderOption {
  id: BeatProvider
  label: string
  /** An address for this provider, shown in the field's placeholder. */
  placeholder: string
  /** What to say under the picker. */
  note: string
  /** Hosts a link may live on; null for a file, which has no address. */
  hosts: string[] | null
}

export const BEAT_PROVIDERS: BeatProviderOption[] = [
  {
    id: 'youtube',
    label: 'YouTube',
    placeholder: 'https://www.youtube.com/watch?v=…',
    note: 'A video or a YouTube Music link — the beat plays in the tab it opens.',
    hosts: ['youtube.com', 'youtu.be', 'music.youtube.com'],
  },
  {
    id: 'beatstars',
    label: 'BeatStars',
    placeholder: 'https://www.beatstars.com/beat/…',
    note: 'The beat’s page, so the licence and the producer stay one tap away.',
    hosts: ['beatstars.com'],
  },
  {
    id: 'airbit',
    label: 'Airbit',
    placeholder: 'https://airbit.com/beat/…',
    note: 'The beat’s page on Airbit.',
    hosts: ['airbit.com'],
  },
  {
    id: 'soundcloud',
    label: 'SoundCloud',
    placeholder: 'https://soundcloud.com/…',
    note: 'A track or playlist page on SoundCloud.',
    hosts: ['soundcloud.com', 'm.soundcloud.com', 'on.soundcloud.com'],
  },
  {
    id: 'traktrain',
    label: 'Traktrain',
    placeholder: 'https://traktrain.com/…',
    note: 'The beat’s page on Traktrain.',
    hosts: ['traktrain.com'],
  },
  {
    id: 'file',
    label: 'Audio file',
    placeholder: '',
    note: 'An audio file is copied to your account with the song, so every signed-in device can play it. It is kept here too, so it plays offline.',
    hosts: null,
  },
]

export function beatProviderOption(id: BeatProvider): BeatProviderOption {
  return BEAT_PROVIDERS.find((provider) => provider.id === id) ?? BEAT_PROVIDERS[0]
}

export function beatProviderLabel(id: BeatProvider): string {
  return beatProviderOption(id).label
}

/** True when `host` is `allowed` or a subdomain of it. */
function hostMatches(host: string, allowed: string): boolean {
  return host === allowed || host.endsWith(`.${allowed}`)
}

/**
 * Reads a pasted address for a provider. A bare `youtube.com/watch?v=…` gets an
 * https scheme; anything that is not http(s), or that lives on another site than
 * the chosen provider, is refused rather than saved as a link that misleads.
 */
export function readBeatLink(
  provider: BeatProvider,
  raw: string,
): { url: string } | { error: string } {
  const trimmed = raw.trim()
  if (!trimmed) return { error: 'Paste the address of the beat.' }
  const option = beatProviderOption(provider)
  if (!option.hosts) return { error: `${option.label} beats are kept on this device, not linked.` }
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed)
  const withScheme = hasScheme ? trimmed : `https://${trimmed}`
  let parsed: URL
  try {
    parsed = new URL(withScheme)
  } catch {
    return { error: 'That does not look like an address.' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { error: 'Only http and https addresses can be linked.' }
  }
  const host = parsed.hostname.toLowerCase()
  if (!option.hosts.some((allowed) => hostMatches(host, allowed))) {
    return { error: `That is not a ${option.label} address.` }
  }
  return { url: parsed.toString() }
}

/** The video id in a YouTube address, so the beat can be embedded. */
export function youtubeId(address: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(address)
  } catch {
    return null
  }
  const host = parsed.hostname.toLowerCase()
  if (host === 'youtu.be') {
    const id = parsed.pathname.split('/').filter(Boolean)[0]
    return id ?? null
  }
  if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
    const fromQuery = parsed.searchParams.get('v')
    if (fromQuery) return fromQuery
    const match = parsed.pathname.match(/^\/(?:embed|shorts|v)\/([^/?#]+)/)
    return match ? match[1] : null
  }
  return null
}

/** The address to open for a beat, or null when it is a local file. */
export function beatAddress(beat: SongBeat | undefined): string | null {
  if (!beat) return null
  if (beat.provider === 'file') return null
  return beat.url ?? null
}

/** Folds a stored beat back into the shape this version understands. */
export function readSongBeat(input: unknown): SongBeat | undefined {
  if (!input || typeof input !== 'object') return undefined
  const beat = input as Partial<SongBeat>
  if (!BEAT_PROVIDERS.some((provider) => provider.id === beat.provider)) return undefined
  const provider = beat.provider as BeatProvider
  const file =
    beat.file && typeof beat.file.id === 'string' && beat.file.id
      ? {
          id: beat.file.id,
          name: typeof beat.file.name === 'string' && beat.file.name ? beat.file.name : 'Beat',
          type: typeof beat.file.type === 'string' && beat.file.type ? beat.file.type : 'audio/mpeg',
        }
      : undefined
  const url = typeof beat.url === 'string' && beat.url.trim() ? beat.url.trim() : undefined
  if (provider === 'file') return file ? { provider, file } : undefined
  return url ? { provider, url } : undefined
}
