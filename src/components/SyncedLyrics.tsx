import { useEffect, useMemo, useRef, useState } from 'react'
import { CloudUpload, Copy, Download, Loader2, Play, Square, Timer } from 'lucide-react'
import type { Song } from '../types'
import { BeatEngine } from '../lib/audio'
import { buildLrc, lrcStamp, plainFromPoints, trackSeconds, type SyncPoint } from '../lib/lrc'
import { publishLyrics } from '../lib/lrclib'
import { getBeatBlob } from '../lib/storage'

interface Props {
  song: Song
  onNotify: (msg: string) => void
}

/**
 * Timed lyrics: play the beat, tap once per bar, and the timeline is written.
 * The same stamps make the `.lrc` and the record LRCLIB publishes, so what the
 * writer hears is what the database gets.
 */
export default function SyncedLyrics({ song, onNotify }: Props) {
  const lines = useMemo(
    () => song.sections.flatMap((section) => section.lines.map((line) => line.text)),
    [song.sections],
  )
  const barMs = (60_000 / Math.max(40, song.bpm)) * 4
  const [times, setTimes] = useState<number[]>(() => lines.map((_, index) => Math.round(index * barMs)))
  const [running, setRunning] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [nextIndex, setNextIndex] = useState(0)
  const [artist, setArtist] = useState(song.artist ?? '')
  const [album, setAlbum] = useState(song.album ?? '')
  const [duration, setDuration] = useState(() => trackSeconds(lines.map((text, i) => ({ at: i * barMs, text })), song.bpm))
  const [publishing, setPublishing] = useState<number | null>(null)
  const [error, setError] = useState('')
  const startRef = useRef(0)
  const engineRef = useRef<BeatEngine | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const audioUrlRef = useRef<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  const points: SyncPoint[] = lines.map((text, index) => ({ at: times[index] ?? 0, text }))
  const lrc = buildLrc({ title: song.title, artist, album, points })
  const filled = points.filter((point) => point.text.trim()).length
  const stamped = Math.min(nextIndex, filled)

  // Bars added or removed while this panel is open get a place on the beat too.
  useEffect(() => {
    setTimes((previous) =>
      previous.length === lines.length ? previous : lines.map((_, index) => Math.round(index * barMs)),
    )
    setNextIndex((previous) => Math.min(previous, lines.length))
  }, [lines.length, barMs])

  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => setElapsed(performance.now() - startRef.current), 100)
    return () => window.clearInterval(timer)
  }, [running])

  const stop = () => {
    engineRef.current?.stop()
    audioRef.current?.pause()
    setRunning(false)
  }

  useEffect(() => {
    return () => {
      engineRef.current?.stop()
      engineRef.current?.dispose()
      engineRef.current = null
      audioRef.current?.pause()
      audioRef.current = null
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current)
      audioUrlRef.current = null
      abortRef.current?.abort()
    }
  }, [])

  const play = async () => {
    const file = song.beat?.provider === 'file' ? song.beat.file : undefined
    setElapsed(0)
    if (file) {
      const blob = await getBeatBlob(file.id).catch(() => null)
      if (blob) {
        if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current)
        const url = URL.createObjectURL(blob)
        audioUrlRef.current = url
        const audio = new Audio(url)
        audio.loop = false
        audioRef.current = audio
        void audio.play().catch(() => undefined)
      }
    }
    if (!audioRef.current) {
      if (!engineRef.current) engineRef.current = new BeatEngine()
      engineRef.current.start(song.bpm, song.beatStyle, 0.7, false)
    }
    // The clock and the audio start together enough for a first pass; the stamps
    // are editable afterwards by stamping again.
    startRef.current = performance.now()
    setRunning(true)
    if (nextIndex >= lines.length) setNextIndex(0)
  }

  const stamp = () => {
    if (!running) {
      onNotify('Start the beat first, then stamp each bar as it lands')
      return
    }
    const at = Math.round(performance.now() - startRef.current)
    setTimes((previous) => {
      const next = [...previous]
      next[nextIndex] = at
      return next
    })
    if (nextIndex + 1 >= lines.length) {
      stop()
      setNextIndex(lines.length)
      onNotify('Every bar has a stamp')
    } else {
      setNextIndex(nextIndex + 1)
    }
  }

  useEffect(() => {
    if (!running) return
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.metaKey || event.ctrlKey) return
      event.preventDefault()
      stamp()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const publish = async () => {
    setError('')
    const controller = new AbortController()
    abortRef.current = controller
    setPublishing(0)
    try {
      await publishLyrics(
        {
          trackName: song.title,
          artistName: artist,
          albumName: album,
          duration,
          plainLyrics: plainFromPoints(points),
          syncedLyrics: lrc,
        },
        {
          signal: controller.signal,
          onProgress: (tries) => setPublishing(tries),
        },
      )
      onNotify('Published to LRCLIB')
      setPublishing(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The lyrics did not reach LRCLIB.')
      setPublishing(null)
    }
  }

  const download = () => {
    const blob = new Blob([lrc], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${song.title.trim() || 'lyrics'}.lrc`
    anchor.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <div className="sync-tool">
      <div className="sync-clock">
        <div>
          <span className="eyebrow">Clock</span>
          <strong>{lrcStamp(elapsed)}</strong>
        </div>
        {running ? (
          <button className="primary-btn sm" onClick={stop}>
            <Square size={13} /> Stop
          </button>
        ) : (
          <button className="primary-btn sm" onClick={() => void play()}>
            <Play size={13} /> Play the beat
          </button>
        )}
        <button className="ghost-btn sm" onClick={stamp} disabled={!running}>
          <Timer size={13} /> Stamp the next bar
        </button>
      </div>
      <p className="tool-note">
        Play the beat, then press Stamp (or the space bar) as each bar lands. Line {Math.min(nextIndex + 1, filled)} of{' '}
        {filled} · stamps so far {stamped}. A bar with no words keeps its time but is left out of the file.
      </p>

      <div className="sync-lines">
        {lines.map((text, index) => (
          <div className={`sync-line ${index === nextIndex && running ? 'is-next' : ''}`} key={index}>
            <span className="sync-stamp">{lrcStamp(times[index] ?? 0)}</span>
            <span className={`sync-text ${text.trim() ? '' : 'is-empty'}`}>{text.trim() || 'empty bar'}</span>
            <button
              className="link-btn"
              onClick={() => {
                setTimes((previous) => {
                  const next = [...previous]
                  next[index] = Math.round(performance.now() - startRef.current)
                  return next
                })
                onNotify('Restamped that bar')
              }}
              disabled={!running}
            >
              restamp
            </button>
          </div>
        ))}
      </div>

      <div className="field-row">
        <label className="field">
          <span className="field-label">Artist</span>
          <input className="text-input" value={artist} onChange={(event) => setArtist(event.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">Album</span>
          <input
            className="text-input"
            value={album}
            onChange={(event) => setAlbum(event.target.value)}
            placeholder="Single, EP, project"
          />
        </label>
        <label className="field">
          <span className="field-label">Length (s)</span>
          <input
            className="text-input"
            type="number"
            min={1}
            max={3600}
            value={duration}
            onChange={(event) => setDuration(Number(event.target.value) || 1)}
          />
        </label>
      </div>

      <div className="button-row">
        <button className="ghost-btn sm" onClick={download}>
          <Download size={13} /> Download .lrc
        </button>
        <button
          className="ghost-btn sm"
          onClick={() => {
            void navigator.clipboard
              .writeText(lrc)
              .then(() => onNotify('LRC copied'))
              .catch(() => onNotify('Copy is blocked in this browser'))
          }}
        >
          <Copy size={13} /> Copy
        </button>
        <button
          className="ghost-btn sm"
          onClick={() => setDuration(trackSeconds(points, song.bpm))}
          title="Take the length from the last stamp"
        >
          Fit length to stamps
        </button>
      </div>

      <pre className="sync-preview">{lrc}</pre>

      <div className="sync-publish">
        <div>
          <span className="eyebrow">LRCLIB</span>
          <p className="tool-note">
            Publishes these timed lines to lrclib.net, where players read them. LRCLIB asks for a
            small proof of work first, so this can take a few seconds.
          </p>
        </div>
        {publishing === null ? (
          <button className="primary-btn sm" onClick={() => void publish()} disabled={!lrc.trim()}>
            <CloudUpload size={14} /> Publish to LRCLIB
          </button>
        ) : (
          <div className="sync-working">
            <Loader2 size={14} className="spin" />
            <span>{publishing.toLocaleString()} hashes…</span>
            <button className="link-btn" onClick={() => abortRef.current?.abort()}>
              stop
            </button>
          </div>
        )}
      </div>
      {error && <p className="lexicon-error">{error}</p>}
    </div>
  )
}
