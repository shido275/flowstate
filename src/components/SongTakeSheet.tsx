import { useEffect, useRef, useState } from 'react'
import { Headphones, Loader2, Mic, Play, Square, Timer, Trash2, X } from 'lucide-react'
import type { Settings, Song, Take } from '../types'
import { uid } from '../types'
import {
  BeatEngine,
  countIn,
  createRecorder,
  primeMicrophone,
  type RecorderHandle,
} from '../lib/audio'
import { beatAddress } from '../lib/beatSources'
import {
  TAKE_UPLOADS_EVENT,
  clearTakeUploadFailure,
  deleteTakeBlob,
  deviceId,
  forgetDownloadedTake,
  getTakeBlob,
  putTakeBlob,
  requestPersistentStorage,
  takeLocation,
  takeUploadFailure,
  takeUploading,
  type TakeUploadFailure,
} from '../lib/storage'
import { beatAudioFor, warmBeat } from '../lib/beatAudio'
import { fetchTakeAudio } from '../lib/cloud/takeAudio'
import { useTakeLocations } from '../lib/cloud/useTakeLocations'
import type { CloudControl } from '../lib/cloud/useCloudSync'
import { IconButton, Sheet, Switch } from './ui'

interface Props {
  open: boolean
  song: Song
  settings: Settings
  cloud: CloudControl
  onClose: () => void
  onUpdateSong: (song: Song) => void
  onNotify: (message: string) => void
}

export default function SongTakeSheet({ open, song, settings, cloud, onClose, onUpdateSong, onNotify }: Props) {
  const [recording, setRecording] = useState(false)
  const [countdown, setCountdown] = useState<number | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [playingId, setPlayingId] = useState<string | null>(null)
  // Pressing play on audio that never came to this device downloads it first;
  // the row says what that wait is.
  const [fetchingId, setFetchingId] = useState<string | null>(null)
  // Each take's upload as the sync pass is doing it: in flight, or failed with
  // the reason the account gave, so the row can say which and offer a retry.
  const [uploading, setUploading] = useState<Set<string>>(() => new Set())
  const [failures, setFailures] = useState<Record<string, TakeUploadFailure>>({})
  const [useCountIn, setUseCountIn] = useState(true)
  const [withBeat, setWithBeat] = useState(true)
  const recorderRef = useRef<RecorderHandle | null>(null)
  const beatRef = useRef<BeatEngine | null>(null)
  const beatAudioRef = useRef<HTMLAudioElement | null>(null)
  // Reading a beat file is asynchronous; a take stopped or a sheet closed while
  // it loads must not leave the beat playing afterwards.
  const beatRequestRef = useRef(0)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const startTimer = useRef<number | null>(null)
  const cancelCount = useRef<(() => void) | null>(null)

  useEffect(() => {
    if (!recording) return
    const started = recorderRef.current?.startedAt ?? performance.now()
    const timer = window.setInterval(() => setElapsed(performance.now() - started), 150)
    return () => window.clearInterval(timer)
  }, [recording])

  // The badges ask the account which takes it holds, and where that cannot be
  // asked they fall back to this browser's own upload marks.
  const { verified, local } = useTakeLocations(
    song.id,
    song.takes.map((take) => take.id),
    open,
  )

  // In-flight sends and failures change while this sheet is open, when a sync
  // pass sends a take, so the list reads them again rather than keeping the
  // first answer.
  useEffect(() => {
    const refresh = () => {
      setUploading(new Set(song.takes.filter((take) => takeUploading(take.id)).map((take) => take.id)))
      const failed: Record<string, TakeUploadFailure> = {}
      for (const take of song.takes) {
        const failure = takeUploadFailure(take.id)
        if (failure?.parked) failed[take.id] = failure
      }
      setFailures(failed)
    }
    refresh()
    window.addEventListener(TAKE_UPLOADS_EVENT, refresh)
    return () => window.removeEventListener(TAKE_UPLOADS_EVENT, refresh)
  }, [song.takes])

  useEffect(() => {
    if (!open) {
      recorderRef.current?.cancel()
      recorderRef.current = null
      beatRef.current?.dispose()
      beatRef.current = null
      stopBeatAudio()
      audioRef.current?.pause()
      audioRef.current = null
      if (startTimer.current) window.clearTimeout(startTimer.current)
      cancelCount.current?.()
      cancelCount.current = null
      setRecording(false)
      setCountdown(null)
      setPlayingId(null)
      setFetchingId(null)
    }
  }, [open])

  useEffect(() => {
    return () => {
      recorderRef.current?.cancel()
      beatRef.current?.dispose()
      stopBeatAudio()
      audioRef.current?.pause()
      if (startTimer.current) window.clearTimeout(startTimer.current)
      cancelCount.current?.()
    }
  }, [])

  // Read the beat when the booth opens, so the count-in lands on loaded audio
  // rather than on a file read.
  const boothBeatFileId = song.beat?.provider === 'file' ? song.beat.file?.id : undefined
  useEffect(() => {
    if (open) warmBeat(boothBeatFileId, ['take'])
  }, [open, boothBeatFileId])

  const startRecording = async () => {
    if (recording || countdown !== null) return
    // The popup has to be opened inside the click, before the microphone prompt
    // and the count-in, or the browser treats it as an unsolicited window.
    if (withBeat && song.beat && song.beat.provider !== 'file') {
      const link = beatAddress(song.beat)
      const opened = link ? window.open(link, '_blank') : null
      if (opened) {
        try {
          opened.opener = null
        } catch {
          // Cross-origin opener already detached.
        }
      } else {
        onNotify('Allow pop-ups to open the beat page while recording')
      }
    }
    const ready = await primeMicrophone()
    if (!ready) {
      onNotify('Microphone access is needed to record the song')
      return
    }
    if (!useCountIn) {
      void beginRecording()
      return
    }
    setCountdown(4)
    cancelCount.current = countIn(4, (beat) => setCountdown(beat))
    startTimer.current = window.setTimeout(() => {
      startTimer.current = null
      cancelCount.current = null
      void beginRecording()
    }, 4 * 600)
  }

  const stopBeatAudio = () => {
    beatRequestRef.current += 1
    beatAudioRef.current?.pause()
    beatAudioRef.current = null
  }

  // The booth follows the song: an uploaded beat loops under the take, and the
  // synth only stands in for a song that has no beat at all. A linked beat cannot
  // be played here, so it is named rather than silently swapped for the synth.
  const startBeat = async () => {
    const token = ++beatRequestRef.current
    const beat = song.beat
    if (!beat) {
      beatRef.current = new BeatEngine()
      beatRef.current.start(song.bpm, settings.beatStyle, settings.volume * 0.6, true)
      return
    }
    if (beat.provider === 'file' && beat.file) {
      const source = await beatAudioFor(song.id, beat.file.id, 'take')
      if (token !== beatRequestRef.current) return
      if (!source) {
        onNotify('That beat file isn’t on this device or in your account — the take will record without it')
        return
      }
      source.audio.loop = true
      source.audio.volume = Math.min(1, settings.volume * 0.6)
      beatAudioRef.current = source.audio
      void source.audio.play().catch(() => onNotify('Could not play the beat file'))
      return
    }
    // A linked beat was opened in its own tab when recording started, before the
    // count-in, so there is nothing to play here.
  }

  const beginRecording = async () => {
    setCountdown(null)
    try {
      recorderRef.current = await createRecorder()
    } catch {
      onNotify('Could not open the microphone')
      return
    }
    setElapsed(0)
    setRecording(true)
    if (withBeat) await startBeat()
  }

  const stopRecording = async () => {
    const recorder = recorderRef.current
    if (!recorder) return
    setRecording(false)
    beatRef.current?.dispose()
    beatRef.current = null
    stopBeatAudio()
    const { blob, duration } = await recorder.stop()
    recorderRef.current = null
    if (blob.size < 2000) {
      onNotify('That take was too short to keep')
      return
    }
    const id = uid()
    try {
      await putTakeBlob(id, blob)
      // A take that lives only here is exactly what the browser would evict first.
      void requestPersistentStorage()
      const number = song.takes.length + 1
      onUpdateSong({
        ...song,
        takes: [
          ...song.takes,
          {
            id,
            name: `Full take ${String(number).padStart(2, '0')}`,
            duration,
            createdAt: Date.now(),
            device: deviceId(),
          },
        ],
      })
      onNotify('Full take saved — it syncs with the song once you are signed in')
    } catch {
      onNotify('Could not save that take')
    }
  }

  const cancelEverything = () => {
    if (startTimer.current) window.clearTimeout(startTimer.current)
    startTimer.current = null
    cancelCount.current?.()
    cancelCount.current = null
    setCountdown(null)
    recorderRef.current?.cancel()
    recorderRef.current = null
    beatRef.current?.dispose()
    beatRef.current = null
    stopBeatAudio()
    setRecording(false)
    setElapsed(0)
  }

  const stopPlayback = () => {
    audioRef.current?.pause()
    audioRef.current = null
    setPlayingId(null)
  }

  const playTake = async (take: Take) => {
    if (playingId === take.id) {
      stopPlayback()
      return
    }
    stopPlayback()
    // Audio recorded elsewhere arrives from the account on the first press of
    // play, then stays cached beside the local takes.
    let blob = await getTakeBlob(take.id).catch(() => null)
    if (!blob) {
      setFetchingId(take.id)
      try {
        blob = await fetchTakeAudio(song.id, take.id)
      } finally {
        setFetchingId(null)
      }
    }
    if (!blob) {
      onNotify(
        take.device && take.device !== deviceId()
          ? 'That take is still in your account — sign in and try again'
          : 'That audio is missing from this device',
      )
      return
    }
    const audio = new Audio(URL.createObjectURL(blob))
    audioRef.current = audio
    setPlayingId(take.id)
    audio.onended = () => setPlayingId(null)
    audio.play().catch(() => onNotify('Could not play that take'))
  }

  const removeTake = async (take: Take) => {
    if (playingId === take.id) stopPlayback()
    await deleteTakeBlob(take.id).catch(() => undefined)
    clearTakeUploadFailure(take.id)
    forgetDownloadedTake(take.id)
    onUpdateSong({ ...song, takes: song.takes.filter((t) => t.id !== take.id) })
  }

  /**
   * A parked take is sent again on demand: the failure record is dropped so the
   * next pass tries it, and the sync is asked for now instead of at the poll.
   */
  const retryUpload = (take: Take) => {
    if (cloud.stage !== 'signed-in') {
      onNotify('Sign in to send takes to your account')
      return
    }
    onNotify('Sending that take again…')
    void cloud.retryTakeUpload(take.id)
  }

  return (
    <Sheet open={open} onClose={onClose} className="take-sheet" label="Record the song">
      <div className="sheet-head">
        <div>
          <span className="eyebrow">Booth recorder</span>
          <h2>Full song take</h2>
          <p className="word-hint">One pass of the whole song, kept next to the lyrics.</p>
        </div>
        <IconButton onClick={onClose} aria-label="Close recorder"><X size={18} /></IconButton>
      </div>

      <div className="history-body">
        <div className="record-options">
          <label className="record-toggle">
            <div>
              <span>Four-beat count-in</span>
              <p>Gives you a bar of clicks before the take starts.</p>
            </div>
            <Switch checked={useCountIn} onChange={setUseCountIn} label="Count-in" />
          </label>
          <label className="record-toggle">
            <div>
              <span>Play the beat</span>
              <p>
                A linked beat opens in its own tab before the count-in; an uploaded one plays here.
                Wear headphones so the mic stays clean.
              </p>
            </div>
            <Switch checked={withBeat} onChange={setWithBeat} label="Play the beat while recording" />
          </label>
        </div>

        <div className="record-console">
          {countdown !== null ? (
            <>
              <div className="countdown" aria-live="polite">{countdown}</div>
              <button className="ghost-btn" onClick={cancelEverything}>Cancel</button>
            </>
          ) : recording ? (
            <>
              <div className="record-time" aria-live="polite">
                <Timer size={16} /> {Math.floor(elapsed / 1000)}s
              </div>
              <button className="primary-btn record-stop" onClick={() => void stopRecording()}>
                <Square size={15} /> Stop and keep it
              </button>
            </>
          ) : (
            <button className="primary-btn record-start" onClick={() => void startRecording()}>
              <Mic size={16} /> Record the song
            </button>
          )}
        </div>

        <p className="record-hint">
          <Headphones size={13} /> Takes are audio only and sync with the song when you are signed
          in. They are not part of the JSON backup, which keeps the file small.
        </p>

        {song.takes.length === 0 ? (
          <p className="word-empty">No full takes yet. A rough pass is still a useful map of the song.</p>
        ) : (
          <div className="song-take-list">
            {song.takes.map((take) => {
              const location = takeLocation(take, verified, local)
              // A take the account already holds is never described as a failed
              // send, whatever a stale record says.
              const failure = location === 'account' ? undefined : failures[take.id]
              return (
                <div className="take-entry" key={take.id}>
                  <div className="take-row">
                    <button
                      className="take-play"
                      onClick={() => void playTake(take)}
                      aria-label={fetchingId === take.id ? 'Fetching take audio' : 'Play take'}
                    >
                      {fetchingId === take.id ? (
                        <Loader2 size={12} className="spin" />
                      ) : playingId === take.id ? (
                        <Square size={11} />
                      ) : (
                        <Play size={12} />
                      )}
                    </button>
                    <input
                      className="take-name"
                      value={take.name}
                      onChange={(event) =>
                        onUpdateSong({
                          ...song,
                          takes: song.takes.map((item) =>
                            item.id === take.id ? { ...item, name: event.target.value } : item,
                          ),
                        })
                      }
                      aria-label="Take name"
                    />
                    <span className="take-time">{Math.round(take.duration / 1000)}s</span>
                    {fetchingId === take.id ? (
                      <span className="take-origin is-fetching" aria-live="polite">
                        <Loader2 size={10} className="spin" /> Fetching…
                      </span>
                    ) : uploading.has(take.id) ? (
                      <span className="take-origin is-sending" aria-live="polite">
                        <Loader2 size={10} className="spin" /> Sending…
                      </span>
                    ) : failure ? (
                      <span
                        className="take-origin is-failed"
                        title={`Not in your account — ${failure.reason}`}
                      >
                        Upload failed
                      </span>
                    ) : location === 'account' ? (
                      <span
                        className="take-origin is-account"
                        title="Saved to your account — plays on any device you sign in on"
                      >
                        In account
                      </span>
                    ) : location === 'device' ? (
                      <span
                        className="take-origin is-device"
                        title="Only on this device — it uploads with the song once you are signed in and online"
                      >
                        This device
                      </span>
                    ) : (
                      <span
                        className="take-origin is-missing"
                        title="Not in your account and not on this device — the audio itself is gone"
                      >
                        Not available
                      </span>
                    )}
                    <button className="icon-mini danger" onClick={() => void removeTake(take)} aria-label="Delete take">
                      <Trash2 size={12} />
                    </button>
                  </div>
                  {failure && (
                    <p className="take-upload-note" role="status">
                      <span>Upload failed — {failure.reason}.</span>
                      <button className="link-btn" onClick={() => retryUpload(take)}>
                        Retry now
                      </button>
                    </p>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </Sheet>
  )
}
