import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import { CloudUpload, Copy, Download, Loader2, Play, Square, Timer, Upload } from 'lucide-react'
import type { Song, Take } from '../types'
import { uid } from '../types'
import { BeatEngine } from '../lib/audio'
import { buildLrc, lrcStamp, plainFromPoints, trackSeconds, type SyncPoint } from '../lib/lrc'
import { publishFailure, publishLyrics, publishStageTitle, type PublishFailure } from '../lib/lrclib'
import { beatAudioFor } from '../lib/beatAudio'
import { deviceId, getTakeBlob, putTakeBlob, takeLocation } from '../lib/storage'
import { fetchTakeAudio } from '../lib/cloud/takeAudio'
import { useTakeLocations } from '../lib/cloud/useTakeLocations'

interface Props {
  song: Song
  onUpdateSong: (song: Song) => void
  onNotify: (msg: string) => void
  /** Called when a full song was added, so its audio can go up to the account now. */
  onAudioAdded?: () => void
}

/**
 * Elapsed time taken from whatever is actually playing: the beat synth runs on a
 * clock, an audio file reports its own position, so a stamp lands on the bar the
 * writer hears rather than on whenever the timer got to run.
 */
function clockMs(audio: HTMLAudioElement | null, startedAt: number): number {
  return audio && !audio.paused ? audio.currentTime * 1000 : performance.now() - startedAt
}

/** How long an audio file runs, read from its header rather than by decoding it. */
function audioSeconds(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const audio = new Audio()
    audio.preload = 'metadata'
    audio.onloadedmetadata = () => {
      const seconds = audio.duration
      URL.revokeObjectURL(url)
      if (Number.isFinite(seconds) && seconds > 0) resolve(seconds)
      else reject(new Error('no duration'))
    }
    audio.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('unreadable'))
    }
    audio.src = url
  })
}

/**
 * Timed lyrics: play the beat, tap once per bar, and the timeline is written.
 * The same stamps make the `.lrc` and the record LRCLIB publishes, so what the
 * writer hears is what the database gets.
 */
export default function SyncedLyrics({ song, onUpdateSong, onNotify, onAudioAdded }: Props) {
  const lines = useMemo(
    () => song.sections.flatMap((section) => section.lines.map((line) => line.text)),
    [song.sections],
  )
  const barMs = (60_000 / Math.max(40, song.bpm)) * 4
  const [times, setTimes] = useState<number[]>(() => lines.map((_, index) => Math.round(index * barMs)))
  const [running, setRunning] = useState(false)
  const [nextIndex, setNextIndex] = useState(0)
  const [artist, setArtist] = useState(song.artist ?? '')
  const [album, setAlbum] = useState(song.album ?? '')
  const [duration, setDuration] = useState(() => trackSeconds(lines.map((text, i) => ({ at: i * barMs, text })), song.bpm))
  const [publishing, setPublishing] = useState<number | null>(null)
  // Which hop stopped, not just that something did: on a phone the message has
  // to say “the relay”, “the token” or “LRCLIB” for the writer to act on it.
  const [failure, setFailure] = useState<PublishFailure | null>(null)
  // The whole point of a finished song here is timing against the real record, so
  // the panel can play one of the song's full takes — or a file dropped in now,
  // which becomes a take — instead of the beat.
  const [takeId, setTakeId] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  // A full song that only lives in the account downloads when the clock starts.
  const [fetching, setFetching] = useState(false)
  // Which takes the account actually holds, asked when this panel opens.
  const { verified, local } = useTakeLocations(
    song.id,
    song.takes.map((item) => item.id),
    true,
  )
  const startRef = useRef(0)
  // Stamps come in faster than a render: a thumb can land twice inside one
  // frame, and the second tap has to take the bar after the first rather than
  // overwrite it. The ref is the real pointer, the state only paints it.
  const nextIndexRef = useRef(0)
  const runningRef = useRef(false)
  runningRef.current = running
  const setPointer = (value: number) => {
    nextIndexRef.current = value
    setNextIndex(value)
  }
  const listRef = useRef<HTMLDivElement | null>(null)
  const engineRef = useRef<BeatEngine | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const songFileRef = useRef<HTMLInputElement | null>(null)
  const takeUrlRef = useRef<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  const take = takeId ? song.takes.find((item) => item.id === takeId) : undefined

  const points: SyncPoint[] = lines.map((text, index) => ({ at: times[index] ?? 0, text }))
  const lrc = buildLrc({ title: song.title, artist, album, points })
  const filled = points.filter((point) => point.text.trim()).length
  const stamped = Math.min(nextIndex, filled)

  // Bars added or removed while this panel is open get a place on the beat too.
  useEffect(() => {
    setTimes((previous) =>
      previous.length === lines.length ? previous : lines.map((_, index) => Math.round(index * barMs)),
    )
    setPointer(Math.min(nextIndexRef.current, lines.length))
  }, [lines.length, barMs])

  // Keep the bar being timed in the middle of its own list, so a stamp always
  // lands on the line the writer is looking at. Only that list scrolls.
  useEffect(() => {
    const list = listRef.current
    if (!list || !running) return
    const row = list.children[nextIndex] as HTMLElement | undefined
    if (!row) return
    list.scrollTop = Math.max(0, row.offsetTop - list.clientHeight / 2 + row.offsetHeight / 2)
  }, [nextIndex, running])

  const releaseTakeUrl = () => {
    if (takeUrlRef.current) URL.revokeObjectURL(takeUrlRef.current)
    takeUrlRef.current = null
  }

  const stop = () => {
    engineRef.current?.stop()
    audioRef.current?.pause()
    audioRef.current = null
    releaseTakeUrl()
    setRunning(false)
  }

  useEffect(() => {
    return () => {
      engineRef.current?.stop()
      engineRef.current?.dispose()
      engineRef.current = null
      audioRef.current?.pause()
      audioRef.current = null
      if (takeUrlRef.current) URL.revokeObjectURL(takeUrlRef.current)
      abortRef.current?.abort()
    }
  }, [])

  const play = async () => {
    audioRef.current?.pause()
    audioRef.current = null
    releaseTakeUrl()
    if (take) {
      setFetching(true)
      try {
      // A take may live only in the account — uploaded on another device — so
      // pressing play fetches it now instead of waiting for a sync pass.
        let blob = await getTakeBlob(take.id).catch(() => null)
        if (!blob) blob = await fetchTakeAudio(song.id, take.id)
        if (!blob) {
          onNotify(
            take.device && take.device !== deviceId()
              ? 'That full song is still in your account — sign in and try again'
              : 'That audio is missing from this device',
          )
          return
        }
        const url = URL.createObjectURL(blob)
        takeUrlRef.current = url
        const audio = new Audio(url)
        audio.loop = false
        // The clock resets itself when the run ends.
        audio.onended = () => setRunning(false)
        audioRef.current = audio
        void audio.play().catch(() => onNotify('Could not play that full song'))
      } finally {
        setFetching(false)
      }
    } else {
      const file = song.beat?.provider === 'file' ? song.beat.file : undefined
      if (file) {
        // A beat picked on another device is in the account; fetching it here is
        // what lets the clock run on the record rather than on the synth.
        const source = await beatAudioFor(song.id, file.id, 'sync')
        if (source) {
          source.audio.loop = false
          audioRef.current = source.audio
          void source.audio.play().catch(() => undefined)
        }
      }
      if (!audioRef.current) {
        if (!engineRef.current) engineRef.current = new BeatEngine()
        engineRef.current.start(song.bpm, song.beatStyle, 0.7, false)
      }
    }
    // The clock and the audio start together enough for a first pass; the stamps
    // are editable afterwards by stamping again.
    startRef.current = performance.now()
    setRunning(true)
    if (nextIndexRef.current >= lines.length) setPointer(0)
  }

  const pickSongFile = async (file: File) => {
    // A full song shares this browser's storage with the beats and takes, so a
    // file too big to keep is refused here rather than filling the quota.
    if (file.size > 60 * 1024 * 1024) {
      onNotify('That file is larger than 60 MB — keep it as an MP3 or M4A.')
      return
    }
    setUploading(true)
    try {
      const id = uid()
      await putTakeBlob(id, file)
      const seconds = await audioSeconds(file).catch(() => 0)
      const number = song.takes.length + 1
      const added: Take = {
        id,
        name: file.name.replace(/\.[^.]+$/, '').trim() || `Full song ${String(number).padStart(2, '0')}`,
        duration: seconds,
        createdAt: Date.now(),
        device: deviceId(),
      }
      onUpdateSong({ ...song, takes: [...song.takes, added] })
      setTakeId(id)
      if (seconds) setDuration(Math.round(seconds))
      onNotify('Full song saved — it syncs with the song once you are signed in')
      // Start the audio up now instead of leaving it for the next poll; the sync
      // pass is what copies the take to the account.
      onAudioAdded?.()
    } catch {
      onNotify('That audio file could not be stored')
    } finally {
      setUploading(false)
    }
  }

  const stamp = () => {
    if (!runningRef.current) {
      onNotify('Start the song or beat first, then stamp each bar as it lands')
      return
    }
    if (!lines.length) return
    const at = Math.round(clockMs(audioRef.current, startRef.current))
    const index = Math.min(nextIndexRef.current, lines.length - 1)
    setTimes((previous) => {
      const next = [...previous]
      next[index] = at
      return next
    })
    const after = index + 1
    setPointer(after)
    if (after >= lines.length) {
      stop()
      onNotify('Every bar has a stamp')
    }
  }

  // One listener for the whole session: it reads the latest stamp through a ref
  // instead of being torn down and rebuilt on every tick of state.
  const stampRef = useRef(stamp)
  stampRef.current = stamp

  useEffect(() => {
    if (!running) return
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.metaKey || event.ctrlKey) return
      const target = event.target as HTMLElement | null
      // A space typed into the artist or album field is a space, not a stamp.
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return
      event.preventDefault()
      stampRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [running])

  const publish = async () => {
    setFailure(null)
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
      // A stop is the writer's own doing, not a failure to explain.
      if (controller.signal.aborted) onNotify('Publish stopped before LRCLIB answered')
      else setFailure(publishFailure(err))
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
          <SyncClock running={running} audioRef={audioRef} startRef={startRef} />
        </div>
        {running ? (
          <button className="primary-btn sm" onClick={stop}>
            <Square size={13} /> Stop
          </button>
        ) : (
          <button className="primary-btn sm" onClick={() => void play()} disabled={fetching}>
            {fetching ? <Loader2 size={13} className="spin" /> : <Play size={13} />}{' '}
            {fetching ? 'Fetching…' : take ? 'Play the full song' : 'Play the beat'}
          </button>
        )}
        <button className="stamp-btn" onClick={stamp} disabled={!running}>
          <Timer size={15} /> Stamp the next bar
        </button>
      </div>

      <div className="sync-source">
        <label className="field">
          <span className="field-label">Play along to</span>
          <select
            className="select"
            value={takeId ?? ''}
            onChange={(event) => {
              const id = event.target.value || null
              setTakeId(id)
              const picked = id ? song.takes.find((item) => item.id === id) : undefined
              if (picked?.duration) setDuration(Math.round(picked.duration))
            }}
            aria-label="What the clock runs on"
          >
            <option value="">The beat</option>
            {song.takes.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} ·{' '}
                {takeLocation(item, verified, local) === 'account'
                  ? 'in your account'
                  : takeLocation(item, verified, local) === 'device'
                    ? 'on this device'
                    : 'audio not available'}
              </option>
            ))}
          </select>
        </label>
        <button
          className="ghost-btn sm"
          onClick={() => songFileRef.current?.click()}
          disabled={uploading}
        >
          <Upload size={13} /> {uploading ? 'Reading the file…' : 'Upload the full song'}
        </button>
        <input
          ref={songFileRef}
          type="file"
          accept="audio/*"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void pickSongFile(file)
          }}
        />
      </div>
      <p className="tool-note">
        Play the beat — or upload the finished song above and play that — then press Stamp (or the
        space bar) as each bar lands. Line {Math.min(nextIndex + 1, filled)} of{' '}
        {filled} · stamps so far {stamped}. A bar with no words keeps its time but is left out of the file.
      </p>

      <div className="sync-lines" ref={listRef}>
        {lines.map((text, index) => (
          <div className={`sync-line ${index === nextIndex && running ? 'is-next' : ''}`} key={index}>
            <span className="sync-stamp">{lrcStamp(times[index] ?? 0)}</span>
            <span className={`sync-text ${text.trim() ? '' : 'is-empty'}`}>{text.trim() || 'empty bar'}</span>
            <button
              className="link-btn"
              onClick={() => {
                setTimes((previous) => {
                  const next = [...previous]
                  next[index] = Math.round(clockMs(audioRef.current, startRef.current))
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
      {failure && (
        <div className="publish-failure" role="alert">
          <span className="eyebrow">{publishStageTitle(failure.stage)}</span>
          <p className="publish-problem">{failure.problem}</p>
          {failure.hint && <p className="publish-hint">{failure.hint}</p>}
        </div>
      )}
    </div>
  )
}

/**
 * The clock is the one thing that changes ten times a second. Kept in its own
 * component, those ticks repaint a single line of text instead of every timed
 * bar, the LRC preview and the publish panel on a phone that is already busy
 * playing audio — which is what made the stamp button feel like it was fighting
 * back while a bar was being timed.
 */
function SyncClock({
  running,
  audioRef,
  startRef,
}: {
  running: boolean
  audioRef: MutableRefObject<HTMLAudioElement | null>
  startRef: MutableRefObject<number>
}) {
  const [elapsed, setElapsed] = useState(0)

  useEffect(() => {
    if (!running) {
      setElapsed(0)
      return
    }
    setElapsed(clockMs(audioRef.current, startRef.current))
    const timer = window.setInterval(
      () => setElapsed(clockMs(audioRef.current, startRef.current)),
      100,
    )
    return () => window.clearInterval(timer)
  }, [running, audioRef, startRef])

  return <strong>{lrcStamp(elapsed)}</strong>
}
