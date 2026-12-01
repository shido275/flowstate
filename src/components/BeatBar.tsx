import { useEffect, useRef, useState } from 'react'
import { ExternalLink, Music2, Pause, Play, Plus } from 'lucide-react'
import type { Song } from '../types'
import { beatProviderLabel } from '../lib/beatSources'
import { getBeatBlob } from '../lib/storage'

/**
 * The beat the song was written to. A linked beat opens where it lives (the
 * producer's page, the video); a beat that was chosen as a file plays here, from
 * this browser's store, because it never travelled with the song.
 */
export default function BeatBar({ song, onEdit, onPlay }: { song: Song; onEdit: () => void; onPlay?: () => void }) {
  const beat = song.beat
  const file = beat?.provider === 'file' ? beat.file : undefined
  const link = beat && beat.provider !== 'file' ? beat.url : undefined
  const [src, setSrc] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const audioRef = useRef<HTMLAudioElement | null>(null)

  useEffect(() => {
    setPlaying(false)
    audioRef.current?.pause()
    audioRef.current = null
    if (!file) {
      setSrc(null)
      return
    }
    let alive = true
    let created: string | null = null
    void getBeatBlob(file.id)
      .then((blob) => {
        if (!alive || !blob) return
        created = URL.createObjectURL(blob)
        setSrc(created)
      })
      .catch(() => undefined)
    return () => {
      alive = false
      if (created) URL.revokeObjectURL(created)
      audioRef.current?.pause()
      audioRef.current = null
    }
  }, [file?.id])

  const toggleFile = () => {
    if (!src) return
    if (!audioRef.current) {
      const audio = new Audio(src)
      audio.loop = true
      audio.onended = () => setPlaying(false)
      audioRef.current = audio
    }
    const audio = audioRef.current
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
          <button className="beat-play" onClick={toggleFile} disabled={!src}>
            {playing ? <Pause size={13} /> : <Play size={13} />}
            <span>{file.name}</span>
          </button>
          {!src && <span className="beat-note">not on this device</span>}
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
