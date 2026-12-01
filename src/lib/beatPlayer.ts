import type { SongBeat } from '../types'
import { youtubeId } from './beatSources'

/**
 * The inline player for a beat that lives on another site.
 *
 * YouTube, SoundCloud and BeatStars publish a single-item player that can be
 * pointed at from the address alone. Airbit and Traktrain only hand embed codes
 * to the producer who sells the beat, so the beat's own page is shown in the
 * same panel and its player is used there rather than sending the writer away.
 */
export interface BeatEmbed {
  src: string
  /** Height the provider's player needs, in pixels. */
  height: number
  /** True when the page itself is the player, not a dedicated embed. */
  framed?: boolean
}

/** The trailing id BeatStars puts at the end of a beat address. */
function beatStarsId(address: string): string | null {
  const match = address.match(/-(\d{4,})(?:[/?#]|$)/)
  return match ? match[1] : null
}

export function beatEmbed(beat: SongBeat | undefined): BeatEmbed | null {
  if (!beat || beat.provider === 'file' || !beat.url) return null
  const address = beat.url

  if (beat.provider === 'youtube') {
    const id = youtubeId(address)
    if (id) {
      return {
        src: `https://www.youtube.com/embed/${encodeURIComponent(id)}?autoplay=1&playsinline=1&rel=0`,
        height: 190,
      }
    }
  }

  if (beat.provider === 'soundcloud') {
    const query = new URLSearchParams({
      url: address,
      auto_play: 'true',
      hide_related: 'true',
      show_comments: 'false',
      show_user: 'true',
      show_reposts: 'false',
      visual: 'false',
    })
    return { src: `https://w.soundcloud.com/player/?${query.toString()}`, height: 166 }
  }

  if (beat.provider === 'beatstars') {
    const id = beatStarsId(address)
    if (id) {
      return { src: `https://www.beatstars.com/embed/track/?id=${id}`, height: 140 }
    }
  }

  return { src: address, height: 300, framed: true }
}

/** The site a linked beat's player is served from, or null for a file beat. */
export function beatOrigin(beat: SongBeat | undefined): string | null {
  const embed = beatEmbed(beat)
  if (!embed) return null
  try {
    return new URL(embed.src).origin
  } catch {
    return null
  }
}

const preconnected = new Set<string>()

/**
 * Open the connection to the site a linked beat plays from while the writer is
 * still on the page. An embed opened cold waits on DNS and TLS before its player
 * even starts downloading; this takes that wait off the tap.
 */
export function preconnectBeat(beat: SongBeat | undefined): void {
  const origin = beatOrigin(beat)
  if (!origin || preconnected.has(origin) || typeof document === 'undefined') return
  preconnected.add(origin)
  const link = document.createElement('link')
  link.rel = 'preconnect'
  link.href = origin
  link.crossOrigin = ''
  document.head.append(link)
}
