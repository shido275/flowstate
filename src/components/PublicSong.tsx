import { useEffect, useState } from 'react'
import { ArrowLeft, Check, Copy } from 'lucide-react'
import { GENRE_LABELS, SECTION_LABELS, type Genre, type SectionKind } from '../types'
import {
  fetchPublicSong,
  type PublicSongDoc,
  type PublicSongResult,
} from '../lib/cloud/publicSong'

function homeHref(): string {
  return `${window.location.origin}${window.location.pathname}`
}

function sectionLabel(section: { kind: string; title: string }): string {
  if (section.title.trim()) return section.title
  return SECTION_LABELS[section.kind as SectionKind] ?? section.kind
}

function lyricText(song: PublicSongDoc): string {
  const parts = [song.title, song.artist, '']
  for (const section of song.sections) {
    parts.push(`[${sectionLabel(section)}]`)
    for (const line of section.lines) parts.push(line.text)
    parts.push('')
  }
  return parts.join('\n').trim()
}

export default function PublicSong({ slug }: { slug: string }) {
  const [result, setResult] = useState<PublicSongResult | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let alive = true
    void fetchPublicSong(slug).then((value) => {
      if (alive) setResult(value)
    })
    return () => {
      alive = false
    }
  }, [slug])

  useEffect(() => {
    if (result?.kind === 'ok') document.title = `${result.song.title} — Flowstate`
  }, [result])

  // The editor normally sets the theme; this page follows the reader's system
  // preference, which is the only setting a visitor has here.
  useEffect(() => {
    const dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  }, [])

  const copyLyrics = async () => {
    if (result?.kind !== 'ok') return
    try {
      await navigator.clipboard.writeText(lyricText(result.song))
      setCopied(true)
    } catch {
      // Nothing to fall back to; selecting the text still works.
    }
  }

  const back = (
    <a className="link-btn" href={homeHref()}>
      <ArrowLeft size={13} /> Open Flowstate
    </a>
  )

  if (!result) {
    return (
      <main className="public-page">
        <div className="public-inner">
          <p className="public-note">Opening the lyrics…</p>
        </div>
      </main>
    )
  }

  if (result.kind === 'unconfigured') {
    return (
      <main className="public-page">
        <div className="public-inner">
          <p className="public-note">
            This build has no cloud project, so a public page cannot be opened from it.
          </p>
          {back}
        </div>
      </main>
    )
  }

  if (result.kind === 'missing' || result.kind === 'error') {
    return (
      <main className="public-page">
        <div className="public-inner">
          <h1 className="public-title">This page isn’t available</h1>
          <p className="public-note">
            {result.kind === 'missing'
              ? 'The link may have been taken down, or it never existed. Ask the writer for a new one.'
              : result.message}
          </p>
          {back}
        </div>
      </main>
    )
  }

  const { song } = result
  const meta = [
    song.artist,
    song.genre ? (GENRE_LABELS[song.genre as Genre] ?? song.genre) : null,
    song.bpm ? `${song.bpm} BPM` : null,
    song.key,
    song.producer ? `prod. ${song.producer}` : null,
  ].filter((value): value is string => Boolean(value))

  return (
    <main className="public-page">
      <article className="public-inner">
        <header className="public-head">
          <span className="eyebrow">Shared lyrics</span>
          <h1 className="public-title">{song.title}</h1>
          {meta.length > 0 && (
            <p className="public-meta">
              {meta.map((value) => (
                <span key={value}>{value}</span>
              ))}
            </p>
          )}
        </header>

        <div className="public-sections">
          {song.sections.map((section, index) => (
            <section className="public-section" key={`${section.kind}-${index}`}>
              <h2 className="public-kind">{sectionLabel(section)}</h2>
              <div className="public-lines">
                {section.lines.map((line, lineIndex) => (
                  <p className="public-line" key={lineIndex}>
                    {line.text}
                  </p>
                ))}
              </div>
            </section>
          ))}
        </div>

        <footer className="public-foot">
          <span>Read-only page, shared from Flowstate. Voice takes stay with the writer.</span>
          <div className="public-actions">
            <button className="ghost-btn sm" onClick={() => void copyLyrics()}>
              {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? 'Copied' : 'Copy lyrics'}
            </button>
            {back}
          </div>
        </footer>
      </article>
    </main>
  )
}
