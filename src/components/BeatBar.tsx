import { useEffect, useRef, useState } from 'react'
import { ExternalLink, Music2, Pause, Play, Plus } from 'lucide-react'
import type { Song } from '../types'
import { beatProviderLabel } from '../lib/beatSources'
import { beatAudioFor, beatSource } from '../lib/beatAudio'
import type { BeatLocation } from '../lib/storage'

/**
 * Where a file beat lives, so a writer can tell why another device cannot hear
 * it: only here, on its way to the account, in the account, or refused.
 */
export interface BeatBarSync {
  state: BeatLocation
  reason?: string
  onRetry: () => void
}

const SYNC_LABEL: Record<BeatBarSync['state'], string> = {
  account: 'in your account',
  device: 'this device only',
  sending: 'sending to your account…',
  failed: 'not sent',
}

/**
 * The beat the song was written to. A linked beat opens where it lives (the
 * producer's page, the video); a beat that was chosen as a file plays here, from
 * this browser's store, and syncs to the account with the song.
 */
export default function BeatBar({ song, onEdit, onPlay, sync }: { song: Song; onEdit: () => void; onPlay?: () => void; sync?: BeatBarSync }) {
  const beat = song.beat
  const file = beat?.provider === 'file' ? beat.file : undefined
  const link = beat && beat.provider !== 'file' ? beat.url : undefined
  const [src, setSrc] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  // A beat picked on another device lives in the account: the first tap here
  // fetches it instead of doing nothing.
  const [loading, setLoading] = useState(false)
  const [absent, setAbsent] = useState(false)
  const audioRef = useRef<HTMLAudioElement | null>(null)

  // The strip takes its player from the shared cache, so a beat the dock has
  // already warmed is ready here on the first tap too.
  useEffect(() => {
    setPlaying(false)
    setLoading(false)
    setAbsent(false)
    audioRef.current?.pause()
    audioRef.current = null
    setSrc(null)
    if (!file) return
    let alive = true
    void beatSource(file.id, 'bar')
      .then((ready) => {
        if (!alive || !ready) return
        setSrc(ready.url)
        audioRef.current = ready.audio
      })
      .catch(() => undefined)
    return () => {
      alive = false
      audioRef.current?.pause()
      audioRef.current = null
    }
  }, [file?.id])

  const toggleFile = async () => {
    if (!file) return
    let audio = audioRef.current
    if (!audio) {
      setLoading(true)
      const ready = await beatAudioFor(song.id, file.id, 'bar').catch(() => null)
      setLoading(false)
      if (!ready) {
        setAbsent(true)
        return
      }
      setAbsent(false)
      setSrc(ready.url)
      audioRef.current = ready.audio
      audio = ready.audio
    }
    if (playing) {
      audio.pause()
      setPlaying(false)
    } else {
      void audio
        .play()
        .then(() => setPlaying(true))
        .catch(() => setPlaying(false))
    }
  }

  if (!beat) {
    return (
      <button className="beat-bar is-empty" onClick={onEdit}>
        <Plus size={13} />
        <span>Add the beat this was written to</span>
      </button>
    )
  }

  return (
    <div className="beat-bar">
      <Music2 size={13} className="beat-icon" />
      {file ? (
        <>
          <button className="beat-play" onClick={() => void toggleFile()} disabled={loading}>
            {playing ? <Pause size={13} /> : <Play size={13} />}
            <span>{file.name}</span>
          </button>
          {!src && (
            <span className="beat-note">
              {loading
                ? 'fetching…'
                : absent
                  ? 'audio not available here'
                  : 'not on this device — tap to load it'}
            </span>
          )}
          {sync && (
            <span
              className={sync.state === 'failed' ? 'beat-sync is-failed' : 'beat-sync'}
              title={
                sync.state === 'device'
                  ? 'Other devices get the beat once it is in your account'
                  : sync.state === 'account'
                    ? 'Every signed-in device can play this beat'
                    : undefined
              }
            >
              {SYNC_LABEL[sync.state]}
              {sync.state === 'failed' && sync.reason ? ` — ${sync.reason}` : ''}
            </span>
          )}
          {sync?.state === 'failed' && (
            <button className="beat-retry" onClick={sync.onRetry}>
              Retry
            </button>
          )}
        </>
      ) : (
        <button
          className="beat-play"
          onClick={() => {
            if (onPlay) onPlay()
            else if (link) window.open(link, '_blank', 'noopener,noreferrer')
          }}
          title={onPlay ? 'Play the beat here' : `Open the beat on ${beatProviderLabel(beat.provider)}`}
        >
          <span>{beatProviderLabel(beat.provider)}</span>
          {onPlay ? <Play size={12} /> : <ExternalLink size={12} />}
        </button>
      )}
      <span className="beat-sep">·</span>
      <button className="beat-edit" onClick={onEdit}>
        Beat
      </button>
    </div>
  )
}
