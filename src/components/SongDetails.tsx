import { useEffect, useRef, useState } from 'react'
import { ImageOff, ImagePlus, Music2, Trash2, Upload, X } from 'lucide-react'
import type { BeatProvider, CoverArt, Song } from '../types'
import { uid } from '../types'
import { BEAT_PROVIDERS, beatProviderOption, readBeatLink } from '../lib/beatSources'
import { deleteBeatBlob, deleteCoverBlob, putBeatBlob, putCoverBlob } from '../lib/storage'
import { forgetBeat } from '../lib/beatAudio'
import { coverFromFile } from '../lib/cover'
import { IconButton, Sheet } from './ui'
import { useCoverState } from './SongArt'

interface Props {
  open: boolean
  song: Song
  onClose: () => void
  onUpdateSong: (song: Song) => void
  onNotify: (msg: string) => void
}

const FIELDS = [
  { key: 'artist', label: 'Artist', placeholder: 'Who the song is by' },
  { key: 'producer', label: 'Producer', placeholder: 'Who made the beat' },
  { key: 'album', label: 'Project', placeholder: 'Album, EP or mixtape' },
  { key: 'year', label: 'Year', placeholder: '2026' },
  { key: 'key', label: 'Key', placeholder: 'C# minor' },
] as const

type FieldKey = (typeof FIELDS)[number]['key']

function readFields(song: Song): Record<FieldKey, string> {
  return {
    artist: song.artist ?? '',
    producer: song.producer ?? '',
    album: song.album ?? '',
    year: song.year ?? '',
    key: song.key ?? '',
  }
}

export default function SongDetails({ open, song, onClose, onUpdateSong, onNotify }: Props) {
  const { url, missing } = useCoverState(song.cover)
  const fileRef = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<Record<FieldKey, string>>(() => readFields(song))
  const [busy, setBusy] = useState(false)
  // The beat is saved the moment it is chosen: it owns a link or a blob, and a
  // half-entered address is not something to carry along with the credits.
  const beatFileRef = useRef<HTMLInputElement>(null)
  const [beatProvider, setBeatProvider] = useState<BeatProvider>(song.beat?.provider ?? 'youtube')
  const [beatUrl, setBeatUrl] = useState(song.beat?.url ?? '')
  const [beatError, setBeatError] = useState('')
  const [beatBusy, setBeatBusy] = useState(false)

  // Only reload the fields when the sheet opens, so picking art mid-edit does not
  // wipe half-typed credits.
  useEffect(() => {
    if (open) setDraft(readFields(song))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const save = () => {
    const next: Song = { ...song }
    for (const field of FIELDS) {
      const value = draft[field.key].trim()
      if (value) next[field.key] = value
      else delete next[field.key]
    }
    onUpdateSong(next)
    onNotify('Details saved')
    onClose()
  }

  const pickCover = async (file: File) => {
    setBusy(true)
    try {
      const blob = await coverFromFile(file)
      const id = `cover-${uid()}`
      await putCoverBlob(id, blob)
      const previous = song.cover?.id
      const cover: CoverArt = { id, type: blob.type || file.type || 'image/*' }
      onUpdateSong({ ...song, cover })
      if (previous && previous !== id) void deleteCoverBlob(previous)
      onNotify('Cover art updated')
    } catch {
      onNotify('That image could not be read')
    } finally {
      setBusy(false)
    }
  }

  const saveBeatLink = () => {
    const read = readBeatLink(beatProvider, beatUrl)
    if ('error' in read) {
      setBeatError(read.error)
      return
    }
    const previous = song.beat?.file?.id
    onUpdateSong({ ...song, beat: { provider: beatProvider, url: read.url } })
    if (previous) {
      forgetBeat(previous)
      void deleteBeatBlob(previous)
    }
    setBeatError('')
    setBeatUrl(read.url)
    onNotify('Beat linked')
  }

  const pickBeatFile = async (file: File) => {
    // The beat shares this browser's storage with every take, so a whole album
    // dropped in by mistake must be refused here rather than fill the quota.
    if (file.size > 40 * 1024 * 1024) {
      setBeatError('That file is larger than 40 MB — link the beat instead.')
      return
    }
    setBeatBusy(true)
    try {
      const id = `beat-${uid()}`
      await putBeatBlob(id, file)
      const previous = song.beat?.file?.id
      onUpdateSong({
        ...song,
        beat: { provider: 'file', file: { id, name: file.name, type: file.type || 'audio/mpeg' } },
      })
      if (previous && previous !== id) {
        forgetBeat(previous)
        void deleteBeatBlob(previous)
      }
      setBeatProvider('file')
      setBeatError('')
      onNotify('Beat file added — it syncs with the song across your devices')
    } catch {
      onNotify('That audio file could not be stored')
    } finally {
      setBeatBusy(false)
    }
  }

  const removeBeat = () => {
    const id = song.beat?.file?.id
    const next: Song = { ...song }
    delete next.beat
    onUpdateSong(next)
    if (id) {
      forgetBeat(id)
      void deleteBeatBlob(id)
    }
    setBeatUrl('')
    onNotify('Beat removed')
  }

  const clearCover = () => {
    const id = song.cover?.id
    const next: Song = { ...song }
    delete next.cover
    onUpdateSong(next)
    if (id) void deleteCoverBlob(id)
    onNotify('Cover art removed')
  }

  return (
    <Sheet open={open} onClose={onClose} className="dialog-sm" label="Song details">
      <div className="sheet-head">
        <div>
          <span className="eyebrow">Liner notes</span>
          <h2>Song details</h2>
        </div>
        <IconButton onClick={onClose} aria-label="Close">
          <X size={16} />
        </IconButton>
      </div>

      <div className="details-body">
        <div className="details-cover">
          <div className={`details-art ${url ? 'has-art' : ''} ${missing ? 'is-elsewhere' : ''}`}>
            {url ? (
              <img src={url} alt="Cover art" />
            ) : missing ? (
              <>
                <ImageOff size={20} strokeWidth={1.6} />
                <span>Elsewhere</span>
              </>
            ) : (
              <ImagePlus size={22} strokeWidth={1.6} />
            )}
          </div>
          <div className="details-cover-actions">
            <button className="ghost-btn sm" onClick={() => fileRef.current?.click()} disabled={busy}>
              <Upload size={13} /> {url ? 'Replace art' : 'Add cover art'}
            </button>
            {song.cover && (
              <button className="ghost-btn sm danger" onClick={clearCover} disabled={busy}>
                <Trash2 size={13} /> Remove
              </button>
            )}
            {missing ? (
              <p className="tool-note">
                This song’s art is in your account. It appears here, on cards and in exports once
                this device has downloaded it — sign in to sync and give it a moment.
              </p>
            ) : (
              <p className="tool-note">
                A square image works best. It follows the song to your other devices and to anyone
                it is shared with.
              </p>
            )}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) void pickCover(file)
            }}
          />
        </div>

        <div className="details-beat">
          <div className="row-between">
            <span className="field-label"><Music2 size={12} /> Beat</span>
            {song.beat && (
              <button className="link-btn" onClick={removeBeat}>
                Remove
              </button>
            )}
          </div>
          <select
            className="select"
            value={beatProvider}
            onChange={(e) => {
              setBeatProvider(e.target.value as BeatProvider)
              setBeatError('')
            }}
            aria-label="Where the beat comes from"
          >
            {BEAT_PROVIDERS.map((provider) => (
              <option key={provider.id} value={provider.id}>{provider.label}</option>
            ))}
          </select>
          {beatProvider === 'file' ? (
            <>
              <button
                className="ghost-btn sm"
                onClick={() => beatFileRef.current?.click()}
                disabled={beatBusy}
              >
                <Upload size={13} /> {song.beat?.file ? 'Replace the audio file' : 'Choose an audio file'}
              </button>
              <input
                ref={beatFileRef}
                type="file"
                accept="audio/*"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (file) void pickBeatFile(file)
                }}
              />
              <p className="tool-note">
                {song.beat?.file
                  ? `${song.beat.file.name} — it follows the song to your other devices and plays offline here.`
                  : 'An audio file is copied to your account with the song, so every signed-in device can play it.'}
              </p>
            </>
          ) : (
            <>
              <div className="beat-link-row">
                <input
                  className="text-input"
                  value={beatUrl}
                  onChange={(e) => {
                    setBeatUrl(e.target.value)
                    setBeatError('')
                  }}
                  placeholder={beatProviderOption(beatProvider).placeholder}
                  aria-label="Beat address"
                  spellCheck={false}
                  onKeyDown={(e) => { if (e.key === 'Enter') saveBeatLink() }}
                />
                <button className="ghost-btn sm" onClick={saveBeatLink} disabled={!beatUrl.trim()}>
                  Link it
                </button>
              </div>
              {beatError && <p className="lexicon-error">{beatError}</p>}
              <p className="tool-note">{beatProviderOption(beatProvider).note}</p>
            </>
          )}
        </div>

        <div className="field-row">
          {FIELDS.slice(0, 2).map((field) => (
            <label className="field" key={field.key}>
              <span className="field-label">{field.label}</span>
              <input
                className="text-input"
                value={draft[field.key]}
                placeholder={field.placeholder}
                onChange={(e) => setDraft((d) => ({ ...d, [field.key]: e.target.value }))}
                onKeyDown={(e) => { if (e.key === 'Enter') save() }}
                spellCheck={false}
              />
            </label>
          ))}
        </div>

        <div className="field-row">
          {FIELDS.slice(2, 4).map((field) => (
            <label className="field" key={field.key}>
              <span className="field-label">{field.label}</span>
              <input
                className="text-input"
                value={draft[field.key]}
                placeholder={field.placeholder}
                onChange={(e) => setDraft((d) => ({ ...d, [field.key]: e.target.value }))}
                onKeyDown={(e) => { if (e.key === 'Enter') save() }}
                spellCheck={false}
              />
            </label>
          ))}
        </div>

        <div className="field-row">
          {FIELDS.slice(4).map((field) => (
            <label className="field" key={field.key}>
              <span className="field-label">{field.label}</span>
              <input
                className="text-input"
                value={draft[field.key]}
                placeholder={field.placeholder}
                onChange={(e) => setDraft((d) => ({ ...d, [field.key]: e.target.value }))}
                onKeyDown={(e) => { if (e.key === 'Enter') save() }}
                spellCheck={false}
              />
            </label>
          ))}
        </div>

        <div className="dialog-actions">
          <button className="ghost-btn" onClick={onClose}>Cancel</button>
          <button className="primary-btn" onClick={save}>Save</button>
        </div>
      </div>
    </Sheet>
  )
}
