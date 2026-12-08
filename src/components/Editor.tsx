import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import {
  ArrowLeft, BookOpen, Bot, Captions, Check, CloudOff, Flame, History as HistoryIcon, ImageOff,
  ImagePlus, LayoutGrid, Maximize2, Minimize2, MonitorPlay, MoreHorizontal, Music2, Palette, Pause,
  Play, Plus, Redo2, Share2, Settings as SettingsIcon, Undo2, X,
} from 'lucide-react'
import type { Line, Section, SectionKind, Settings, Snippet, Song } from '../types'
import { SECTION_LABELS, SECTION_OPTIONS, blankLine, blankSection, uid } from '../types'
import { collectFamilies, lineSyllables } from '../lib/engine'
import { useDictionaryEpoch } from '../lib/useDictionary'
import { rhymeScheme } from '../lib/analysis'
import {
  downloadSongJson, downloadSongLrc, downloadSongMarkdown, downloadSongTxt,
} from '../lib/export'
import { BeatEngine, tapBpm } from '../lib/audio'
import { beatAddress, beatProviderLabel } from '../lib/beatSources'
import { beatEmbed, preconnectBeat } from '../lib/beatPlayer'
import { beatAudioFor, warmBeat } from '../lib/beatAudio'
import {
  BEAT_UPLOADS_EVENT,
  beatLocation,
  beatUploadFailure,
  deleteTakeBlob,
  formatRelative,
} from '../lib/storage'
import type { SongVersion } from '../lib/versions'
import LineRow, { type WordTarget } from './LineRow'
import WordDrawer from './WordDrawer'
import Tools, { type ToolTab } from './Tools'
import SettingsSheet from './SettingsSheet'
import HistorySheet from './HistorySheet'
import SongTakeSheet from './SongTakeSheet'
import ShareSheet from './ShareSheet'
import SongDetails from './SongDetails'
import BeatBar from './BeatBar'
import { useCoverState } from './SongArt'
import Teleprompter from './Teleprompter'
import type { CloudControl } from '../lib/cloud/useCloudSync'
import { BpmInput, IconButton, useMenuPlacement } from './ui'

interface Props {
  song: Song
  settings: Settings
  lexicon: Record<string, string>
  snippets: Snippet[]
  streak: number
  saveStatus: 'saving' | 'saved' | 'error'
  resolvedTheme: string
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  onUpdateSong: (song: Song) => void
  onUpdateSettings: (patch: Partial<Settings>) => void
  onUpdateLexicon: (lexicon: Record<string, string>) => void
  onBack: () => void
  onNotify: (msg: string) => void
  onDeleteSong: () => void
  onExportBackup: () => void
  onImportBackup: (text: string) => void
  onDeleteAllSongs: () => void
  onSaveVersion: () => void
  onRestoreVersion: (version: SongVersion) => void
  onAddSnippet: (text: string) => void
  onRemoveSnippet: (id: string) => void
  cloud: CloudControl
}

const RHYME_MODES: Settings['rhymeMode'][] = ['off', 'strict', 'rap', 'loose']

export default function Editor({
  song, settings, lexicon, snippets, streak, saveStatus, resolvedTheme, canUndo, canRedo,
  onUndo, onRedo, onUpdateSong, onUpdateSettings, onUpdateLexicon, onBack, onNotify,
  onDeleteSong, onExportBackup, onImportBackup, onDeleteAllSongs, onSaveVersion,
  onRestoreVersion, onAddSnippet, onRemoveSnippet, cloud,
}: Props) {
  // Re-render once the pronunciation dictionary chunk lands.
  useDictionaryEpoch()
  const [activeLineId, setActiveLineId] = useState<string | null>(null)
  const [wordTarget, setWordTarget] = useState<WordTarget | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  const [toolsTab, setToolsTab] = useState<ToolTab>('rhyme')
  const [prompterOpen, setPrompterOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [songTakesOpen, setSongTakesOpen] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [focusMode, setFocusMode] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [sectionMenu, setSectionMenu] = useState<string | null>(null)
  // The two header menus open downwards; near the foot of the screen that used
  // to leave everything past the third item off-screen.
  const menuRef = useMenuPlacement<HTMLDivElement>(menuOpen)
  const sectionMenuRef = useMenuPlacement<HTMLDivElement>(sectionMenu !== null)
  const [pendingSectionDelete, setPendingSectionDelete] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const [beatOpen, setBeatOpen] = useState(false)
  const lineRefs = useRef(new Map<string, HTMLTextAreaElement>())
  const engineRef = useRef<BeatEngine | null>(null)
  const beatAudioRef = useRef<HTMLAudioElement | null>(null)
  const beatLoadingRef = useRef(false)
  const taps = useRef<number[]>([])
  const focusedOnce = useRef(false)
  const cover = useCoverState(song.cover)
  const beatFileId = song.beat?.provider === 'file' ? song.beat.file?.id : undefined
  // The badge reads the beat's upload mark and failure from storage; this event
  // is how it hears about a send that started, finished or was refused.
  const [, setBeatSyncTick] = useState(0)
  useEffect(() => {
    const refresh = () => setBeatSyncTick((tick) => tick + 1)
    window.addEventListener(BEAT_UPLOADS_EVENT, refresh)
    return () => window.removeEventListener(BEAT_UPLOADS_EVENT, refresh)
  }, [])

  // The cache owns the beat's object URL and its warmed player, so leaving a
  // song only has to stop the sound.
  const releaseBeatAudio = () => {
    beatAudioRef.current?.pause()
    beatAudioRef.current = null
  }

  // Another song, another beat: let go of the file that was playing and close
  // the linked beat's player.
  useEffect(() => {
    engineRef.current?.stop()
    releaseBeatAudio()
    setPlaying(false)
    setBeatOpen(false)
  }, [beatFileId, song.beat?.url])

  // Read the song's beat while the writer is still reading their bars, so the
  // Beat button starts audio instead of a file read. The strip is warmed with it.
  useEffect(() => {
    warmBeat(beatFileId, ['dock', 'bar'])
  }, [beatFileId])

  // A linked beat's player has to reach its own site; start that handshake now
  // rather than on the tap.
  useEffect(() => {
    preconnectBeat(song.beat)
  }, [song.beat?.provider, song.beat?.url])

  const allLines = useMemo(
    () => song.sections.flatMap((s) => s.lines.map((l) => l.text)),
    [song],
  )
  const families = useMemo(
    () => collectFamilies(allLines, settings.rhymeMode),
    [allLines, settings.rhymeMode],
  )
  const schemes = useMemo(
    () => new Map(song.sections.map((s) => [s.id, rhymeScheme(s)])),
    [song.sections],
  )

  const totalSyllables = useMemo(() => allLines.reduce((n, l) => n + lineSyllables(l), 0), [allLines])
  const filledBars = allLines.filter((l) => l.trim()).length

  useEffect(() => {
    if (focusedOnce.current) return
    focusedOnce.current = true
    const firstLine = song.sections.flatMap((s) => s.lines).find((l) => !l.text.trim())
    if (firstLine) {
      window.setTimeout(() => lineRefs.current.get(firstLine.id)?.focus(), 180)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    engineRef.current?.update({
      bpm: song.bpm,
      style: settings.beatStyle,
      volume: settings.volume,
      click: settings.click,
    })
  }, [song.bpm, settings.beatStyle, settings.volume, settings.click])

  // The song owns its tempo: the dock, tag chips and exports all read `song.bpm`.
  // The app-wide default follows it so the next song starts where this one left off.
  const setTempo = (patch: Partial<Settings>) => {
    if (patch.bpm !== undefined && patch.bpm !== song.bpm) {
      onUpdateSong({ ...song, bpm: patch.bpm })
    }
    onUpdateSettings(patch)
  }

  useEffect(() => {
    if (song.bpm === settings.bpm) return
    onUpdateSettings({ bpm: song.bpm })
  }, [song.bpm, settings.bpm, onUpdateSettings])

  useEffect(() => {
    return () => {
      engineRef.current?.dispose()
      engineRef.current = null
      releaseBeatAudio()
    }
  }, [])

  useEffect(() => {
    if (!focusMode) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFocusMode(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [focusMode])

  // On phones the on-screen keyboard shrinks the visual viewport; tuck the dock
  // away instead of letting it sit on top of the bar being written.
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const update = () => {
      const keyboardOpen = window.innerHeight - viewport.height > 120
      document.documentElement.classList.toggle('kb-open', keyboardOpen)
      document.documentElement.style.setProperty('--vvh', `${viewport.height}px`)
      // How much of the screen the keys take, so the dock's tempo field can sit
      // above them while it is being typed into. Android shrinks the layout
      // viewport with the keyboard, which leaves this at zero and needs no lift.
      const keys = Math.max(0, Math.round(window.innerHeight - viewport.height))
      document.documentElement.style.setProperty('--kb', `${keys}px`)
    }
    update()
    viewport.addEventListener('resize', update)
    return () => {
      viewport.removeEventListener('resize', update)
      document.documentElement.classList.remove('kb-open')
      document.documentElement.style.removeProperty('--vvh')
      document.documentElement.style.removeProperty('--kb')
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        downloadSongTxt(song)
        onNotify('Text file saved')
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [song, onNotify])

  useEffect(() => {
    if (!sectionMenu) return
    const close = () => setSectionMenu(null)
    document.addEventListener('click', close)
    return () => document.removeEventListener('click', close)
  }, [sectionMenu])

  useEffect(() => {
    if (!menuOpen && !sectionMenu) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setMenuOpen(false)
      setSectionMenu(null)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [menuOpen, sectionMenu])

  const registerRef = (id: string, el: HTMLTextAreaElement | null) => {
    if (el) lineRefs.current.set(id, el)
    else lineRefs.current.delete(id)
  }

  const focusLine = (id: string, caret: 'end' | number = 'end') => {
    window.setTimeout(() => {
      const el = lineRefs.current.get(id)
      if (!el) return
      el.focus()
      const pos = caret === 'end' ? el.value.length : Math.max(0, Math.min(caret, el.value.length))
      el.setSelectionRange(pos, pos)
    }, 20)
  }

  const patchSection = (sectionId: string, updater: (section: Section) => Section) => {
    onUpdateSong({
      ...song,
      sections: song.sections.map((s) => (s.id === sectionId ? updater(s) : s)),
    })
  }

  const patchLine = (sectionId: string, lineId: string, patch: Partial<Line>) => {
    patchSection(sectionId, (section) => ({
      ...section,
      lines: section.lines.map((l) => (l.id === lineId ? { ...l, ...patch } : l)),
    }))
  }

  const updateSectionField = (sectionId: string, patch: Partial<Section>) => {
    patchSection(sectionId, (s) => ({ ...s, ...patch }))
  }

  const addLine = (sectionId: string, afterLineId?: string, text = '') => {
    const line = blankLine(text)
    patchSection(sectionId, (section) => {
      const index = afterLineId ? section.lines.findIndex((l) => l.id === afterLineId) : -1
      const lines = [...section.lines]
      lines.splice(index >= 0 ? index + 1 : lines.length, 0, line)
      return { ...section, lines }
    })
    focusLine(line.id, text ? 'end' : 0)
    return line.id
  }

  const splitLine = (sectionId: string, lineId: string, start: number, end: number) => {
    const section = song.sections.find((s) => s.id === sectionId)
    const line = section?.lines.find((l) => l.id === lineId)
    if (!section || !line) return
    const before = line.text.slice(0, start)
    const after = line.text.slice(end)
    const newLine = blankLine(after)
    patchSection(sectionId, (sec) => {
      const index = sec.lines.findIndex((l) => l.id === lineId)
      const lines = [...sec.lines]
      lines[index] = { ...line, text: before }
      lines.splice(index + 1, 0, newLine)
      return { ...sec, lines }
    })
    focusLine(newLine.id, 0)
  }

  const pasteLines = (sectionId: string, lineId: string, pasted: string[]) => {
    const section = song.sections.find((s) => s.id === sectionId)
    const line = section?.lines.find((l) => l.id === lineId)
    if (!section || !line) return
    const el = lineRefs.current.get(lineId)
    const start = el?.selectionStart ?? line.text.length
    const end = el?.selectionEnd ?? start
    const first = pasted[0] ?? ''
    const rest = pasted.slice(1).map((t) => blankLine(t))
    patchSection(sectionId, (sec) => {
      const index = sec.lines.findIndex((l) => l.id === lineId)
      const lines = [...sec.lines]
      lines[index] = { ...line, text: line.text.slice(0, start) + first + line.text.slice(end) }
      lines.splice(index + 1, 0, ...rest)
      return { ...sec, lines }
    })
    const target = rest.length ? rest[rest.length - 1] : line
    focusLine(target.id, 'end')
  }

  const removeLine = (sectionId: string, lineId: string) => {
    const section = song.sections.find((s) => s.id === sectionId)
    if (!section) return
    if (section.lines.length <= 1) {
      patchLine(sectionId, lineId, { text: '' })
      return
    }
    const doomed = section.lines.find((l) => l.id === lineId)
    doomed?.takes.forEach((take) => void deleteTakeBlob(take.id))
    const index = section.lines.findIndex((l) => l.id === lineId)
    const nextFocus = section.lines[index - 1]?.id ?? section.lines[index + 1]?.id
    patchSection(sectionId, (sec) => ({ ...sec, lines: sec.lines.filter((l) => l.id !== lineId) }))
    if (nextFocus) focusLine(nextFocus, 'end')
  }

  const navigateLine = (sectionId: string, lineId: string, dir: -1 | 1) => {
    const ordered = song.sections.flatMap((s) => s.lines.map((l) => l.id))
    const idx = ordered.indexOf(lineId)
    const next = ordered[idx + dir]
    if (next) focusLine(next, dir === -1 ? 'end' : 'end')
    else if (dir === 1) {
      const section = song.sections.find((s) => s.id === sectionId)
      if (section) addLine(section.id)
    } else {
      const prev = ordered[idx - 1]
      if (prev) focusLine(prev, 'end')
    }
  }

  const addSection = () => {
    const kind: SectionKind = 'verse'
    const number = song.sections.filter((s) => s.kind === 'verse').length + 1
    const section = { ...blankSection(kind, `Verse ${number}`), lines: [blankLine(), blankLine(), blankLine(), blankLine()] }
    onUpdateSong({ ...song, sections: [...song.sections, section] })
    onNotify('Section added')
  }

  // A copy of the part as it stands, right after it: pull a hook or a chorus
  // forward instead of retyping it. Only the words carry over — bar takes were
  // recorded against the original lines, and drafts are alternates for those
  // bars, so a copy that shared them would leave two parts owning one recording.
  const duplicateSection = (sectionId: string) => {
    const index = song.sections.findIndex((s) => s.id === sectionId)
    if (index < 0) return
    const source = song.sections[index]
    const copy: Section = {
      ...source,
      id: uid(),
      lines: source.lines.map((line) => blankLine(line.text)),
    }
    const sections = [...song.sections]
    sections.splice(index + 1, 0, copy)
    onUpdateSong({ ...song, sections })
    setSectionMenu(null)
    onNotify(`Duplicated ${source.title}`)
  }

  const moveSection = (sectionId: string, dir: -1 | 1) => {
    const index = song.sections.findIndex((s) => s.id === sectionId)
    const target = index + dir
    if (index < 0 || target < 0 || target >= song.sections.length) return
    const sections = [...song.sections]
    const [item] = sections.splice(index, 1)
    sections.splice(target, 0, item)
    onUpdateSong({ ...song, sections })
  }

  // Bars move by dragging their grip, and the same move sits on the arrow keys
  // so the order is reachable without a pointer. The gesture lives in refs and
  // window listeners, which lets a bar be dropped into another section's list.
  const songRef = useRef(song)
  songRef.current = song
  const lineDrag = useRef<{ sectionId: string; lineId: string; startX: number; startY: number; moved: boolean } | null>(null)
  const lineDrop = useRef<{ lineId: string; after: boolean } | null>(null)
  const [dragLine, setDragLine] = useState<string | null>(null)
  const [dropLine, setDropLine] = useState<{ lineId: string; after: boolean } | null>(null)
  const moveLineRef = useRef<(from: string, line: string, target: string, after: boolean) => void>(() => {})

  moveLineRef.current = (fromSectionId, lineId, targetLineId, after) => {
    const current = songRef.current
    const sections = current.sections.map((s) => ({ ...s, lines: [...s.lines] }))
    const source = sections.find((s) => s.id === fromSectionId)
    const target = sections.find((s) => s.lines.some((l) => l.id === targetLineId))
    if (!source || !target) return
    const at = source.lines.findIndex((l) => l.id === lineId)
    if (at < 0) return
    const [moved] = source.lines.splice(at, 1)
    let insert = target.lines.findIndex((l) => l.id === targetLineId)
    if (insert < 0) insert = target.lines.length
    else if (after) insert += 1
    target.lines.splice(insert, 0, moved)
    // A section always keeps one empty bar to write on.
    if (source.lines.length === 0) source.lines.push(blankLine())
    onUpdateSong({ ...current, sections })
    setActiveLineId(lineId)
  }

  const beginLineDrag = (event: ReactPointerEvent<HTMLButtonElement>, sectionId: string, lineId: string) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    lineDrag.current = { sectionId, lineId, startX: event.clientX, startY: event.clientY, moved: false }
  }

  const nudgeLine = (sectionId: string, lineId: string, dir: -1 | 1) => {
    const flat = song.sections.flatMap((s) => s.lines.map((l) => l.id))
    const index = flat.indexOf(lineId)
    const neighbour = flat[index + dir]
    if (!neighbour) return
    moveLineRef.current(sectionId, lineId, neighbour, dir > 0)
  }

  useEffect(() => {
    const move = (event: PointerEvent) => {
      const drag = lineDrag.current
      if (!drag) return
      if (!drag.moved) {
        if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 7) return
        drag.moved = true
        setDragLine(drag.lineId)
      }
      const row = (document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null)
        ?.closest<HTMLElement>('[data-line-id]')
      const id = row?.dataset.lineId
      if (!row || !id || id === drag.lineId) {
        lineDrop.current = null
        setDropLine(null)
        return
      }
      const rect = row.getBoundingClientRect()
      const hint = { lineId: id, after: event.clientY > rect.top + rect.height / 2 }
      lineDrop.current = hint
      setDropLine(hint)
    }
    const finish = () => {
      const drag = lineDrag.current
      const drop = lineDrop.current
      lineDrag.current = null
      lineDrop.current = null
      setDragLine(null)
      setDropLine(null)
      if (drag?.moved && drop) moveLineRef.current(drag.sectionId, drag.lineId, drop.lineId, drop.after)
    }
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      lineDrag.current = null
      lineDrop.current = null
      setDragLine(null)
      setDropLine(null)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
    window.addEventListener('keydown', cancel)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      window.removeEventListener('keydown', cancel)
    }
  }, [])

  const deleteSection = (sectionId: string) => {
    if (song.sections.length <= 1) {
      onNotify('Every song needs at least one section')
      return
    }
    onUpdateSong({ ...song, sections: song.sections.filter((s) => s.id !== sectionId) })
    setPendingSectionDelete(null)
    setSectionMenu(null)
    onNotify('Section deleted')
  }

  const startSynthBeat = () => {
    if (!engineRef.current) engineRef.current = new BeatEngine()
    engineRef.current.start(song.bpm, settings.beatStyle, settings.volume, settings.click)
    setPlaying(true)
  }

  // The beat is already read and buffered from when the song opened, so this is
  // normally a play() on a loaded element. A beat that is set is never answered
  // with the synth: if the file is gone, say so and play nothing.
  const playBeatFile = async (id: string) => {
    if (beatLoadingRef.current) return
    beatLoadingRef.current = true
    try {
      const source = await beatAudioFor(song.id, id, 'dock')
      if (!source) {
        onNotify('That beat file isn’t on this device or in your account — add it again to play it')
        return
      }
      beatAudioRef.current = source.audio
      await source.audio.play()
      setPlaying(true)
    } catch {
      setPlaying(false)
    } finally {
      beatLoadingRef.current = false
    }
  }

  // The dock plays whatever the song says it was written to: a file from this
  // browser, a linked beat in an inline player, and the synth only when there is
  // no beat to follow.
  const toggleBeat = () => {
    const beat = song.beat
    if (playing) {
      engineRef.current?.stop()
      beatAudioRef.current?.pause()
      setPlaying(false)
      return
    }
    if (beatOpen) {
      setBeatOpen(false)
      return
    }
    if (beatEmbed(beat)) {
      setBeatOpen(true)
      return
    }
    if (beat?.provider === 'file' && beat.file) {
      void playBeatFile(beat.file.id)
      return
    }
    startSynthBeat()
  }

  const tapTempo = () => {
    const now = performance.now()
    taps.current = [...taps.current.filter((t) => now - t < 3000), now].slice(-6)
    const bpm = tapBpm(taps.current)
    if (bpm) setTempo({ bpm })
  }

  const applyWord = (replacement: string) => {
    if (!wordTarget) return
    const section = song.sections.find((s) => s.id === wordTarget.sectionId)
    const line = section?.lines.find((l) => l.id === wordTarget.lineId)
    if (!line) return
    const text = line.text.slice(0, wordTarget.start) + replacement + line.text.slice(wordTarget.end)
    const caret = wordTarget.start + replacement.length
    patchLine(wordTarget.sectionId, wordTarget.lineId, { text })
    setWordTarget(null)
    focusLine(wordTarget.lineId, caret)
  }

  const jumpToLine = (lineId: string) => {
    setActiveLineId(lineId)
    focusLine(lineId, 'end')
    window.setTimeout(() => {
      document.querySelector(`[data-line-id="${lineId}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }, 60)
  }

  const cycleRhymeMode = () => {
    const i = RHYME_MODES.indexOf(settings.rhymeMode)
    onUpdateSettings({ rhymeMode: RHYME_MODES[(i + 1) % RHYME_MODES.length] })
  }

  const openTools = (tab: ToolTab) => {
    setToolsTab(tab)
    setToolsOpen(true)
  }

  const saveLabel = saveStatus === 'saving' ? 'Saving…' : saveStatus === 'error' ? 'Save failed' : 'Saved'
  const beatView = beatEmbed(song.beat)
  const beatLink = beatAddress(song.beat)

  return (
    <div className={`editor page ${focusMode ? 'is-focus' : ''}`} style={{ ['--font-scale' as string]: settings.fontScale }}>
      <header className="editor-topbar">
        <IconButton onClick={onBack} aria-label="Back to library" className="back-btn">
          <ArrowLeft size={19} />
        </IconButton>
        <div className="editor-titles">
          <span className="eyebrow">Edit song</span>
          <div className="editor-meta">
            {filledBars} bar{filledBars === 1 ? '' : 's'} · {song.sections.length} part{song.sections.length === 1 ? '' : 's'}
            <span className={`save-dot ${saveStatus}`} title={saveLabel} />
            <span className="save-label">{saveLabel}</span>
            {streak > 0 && <span className="editor-streak"><Flame size={12} /> {streak}</span>}
          </div>
        </div>
        <div className="head-actions editor-actions">
          <div className="undo-group">
            <IconButton onClick={onUndo} disabled={!canUndo} title="Undo (⌘/Ctrl+Z)" aria-label="Undo">
              <Undo2 size={17} />
            </IconButton>
            <IconButton onClick={onRedo} disabled={!canRedo} title="Redo (⇧⌘/Ctrl+Y)" aria-label="Redo">
              <Redo2 size={17} />
            </IconButton>
            <IconButton onClick={() => setHistoryOpen(true)} title="Version history" aria-label="Version history">
              <HistoryIcon size={17} />
            </IconButton>
          </div>
          <IconButton onClick={() => setFocusMode(true)} title="Focus mode" aria-label="Focus mode">
            <Maximize2 size={17} />
          </IconButton>
          <IconButton onClick={() => openTools('song')} title="Full song" aria-label="Full song" className="fullsong-btn">
            <BookOpen size={17} />
          </IconButton>
          <IconButton onClick={() => openTools('rhyme')} title="Studio tools" aria-label="Studio tools">
            <LayoutGrid size={17} />
          </IconButton>
          <IconButton onClick={() => setSettingsOpen(true)} title="Settings" aria-label="Settings">
            <SettingsIcon size={17} />
          </IconButton>
          <div className="header-menu-wrap">
            <IconButton onClick={() => setMenuOpen((v) => !v)} title="More" aria-label="More song actions">
              <MoreHorizontal size={18} />
            </IconButton>
            {menuOpen && (
              <>
                <div className="menu-backdrop" onClick={() => setMenuOpen(false)} />
                <div className="card-menu header-menu" ref={menuRef}>
                  <button disabled={!canUndo} onClick={() => { onUndo(); setMenuOpen(false) }}>Undo</button>
                  <button disabled={!canRedo} onClick={() => { onRedo(); setMenuOpen(false) }}>Redo</button>
                  <div className="menu-sep" role="separator" />
                  <button onClick={() => { setSongTakesOpen(true); setMenuOpen(false) }}>Record the whole song…</button>
                  <button onClick={() => { openTools('synced'); setMenuOpen(false) }}>
                    <Captions size={13} /> Synced lyrics &amp; LRCLIB…
                  </button>
                  {settings.aiEnabled && (
                    <button onClick={() => { openTools('assistant'); setMenuOpen(false) }}>
                      <Bot size={13} /> AI assistant…
                    </button>
                  )}
                  <button onClick={() => { setShareOpen(true); setMenuOpen(false) }}>
                    <Share2 size={13} /> Share this song…
                  </button>
                  <button onClick={() => { setHistoryOpen(true); setMenuOpen(false) }}>Version history…</button>
                  <button onClick={() => { onSaveVersion(); setMenuOpen(false) }}>Save a version now</button>
                  <div className="menu-sep" role="separator" />
                  <button onClick={() => { downloadSongTxt(song); setMenuOpen(false); onNotify('Text file saved') }}>Download .txt</button>
                  <button onClick={() => { downloadSongMarkdown(song); setMenuOpen(false); onNotify('Markdown saved') }}>Download .md</button>
                  <button onClick={() => { downloadSongLrc(song); setMenuOpen(false); onNotify('LRC timeline saved') }}>Download .lrc</button>
                  <button onClick={() => { downloadSongJson(song); setMenuOpen(false); onNotify('Song JSON saved') }}>Download .json</button>
                  <div className="menu-sep" role="separator" />
                  <button onClick={() => { setPrompterOpen(true); setMenuOpen(false) }}>Booth teleprompter</button>
                  <button onClick={() => { setSettingsOpen(true); setMenuOpen(false) }}>Song settings</button>
                  <button className="danger" onClick={() => { setMenuOpen(false); onDeleteSong() }}>
                    Move song to trash
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      {focusMode && (
        <button className="focus-exit" onClick={() => setFocusMode(false)}>
          <Minimize2 size={15} /> Exit focus
        </button>
      )}

      <main className="editor-paper">
        <div className="song-head">
          <button
            className={`song-cover ${cover.url ? 'has-art' : ''} ${cover.missing ? 'is-elsewhere' : ''}`}
            onClick={() => setDetailsOpen(true)}
            aria-label={
              cover.missing
                ? 'Cover art has not downloaded to this device yet'
                : cover.url
                  ? 'Change cover art and credits'
                  : 'Add cover art and credits'
            }
            title={cover.missing ? 'Cover art has not downloaded to this device yet' : 'Cover art and credits'}
          >
            {cover.url ? (
              <img src={cover.url} alt="" />
            ) : cover.missing ? (
              <><ImageOff size={18} strokeWidth={1.6} /><span>Elsewhere</span></>
            ) : (
              <><ImagePlus size={18} strokeWidth={1.6} /><span>Art</span></>
            )}
          </button>
          <div className="song-head-text">
            <input
              className="song-title-input"
              value={song.title}
              onChange={(e) => onUpdateSong({ ...song, title: e.target.value })}
              aria-label="Song title"
              spellCheck={false}
            />
            <div className="song-meta-line">
              <button className="meta-chip" onClick={() => openTools('cowrite')}>{song.genre}</button>
              <span>·</span>
              <span>{song.bpm} BPM</span>
              {song.key && (
                <>
                  <span>·</span>
                  <button className="meta-chip" onClick={() => setDetailsOpen(true)}>{song.key}</button>
                </>
              )}
              <span>·</span>
              <button className="meta-chip" onClick={() => setSettingsOpen(true)}>{song.folder}</button>
              {(song.artist || song.album || song.year) && (
                <>
                  <span>·</span>
                  <span className="credit-line">
                    {[song.artist, song.album, song.year].filter(Boolean).join(' · ')}
                  </span>
                </>
              )}
              {song.producer && (
                <>
                  <span>·</span>
                  <span className="credit-line">prod. {song.producer}</span>
                </>
              )}
              {song.topic && (
                <>
                  <span>·</span>
                  <span className="topic-line">{song.topic}</span>
                </>
              )}
              <button className="meta-chip credit-chip" onClick={() => setDetailsOpen(true)}>
                {cover.url || cover.missing || song.artist || song.album || song.year || song.producer
                  ? 'Credits'
                  : '+ Art & credits'}
              </button>
            </div>
          </div>
        </div>

        <BeatBar
          song={song}
          onEdit={() => setDetailsOpen(true)}
          onPlay={() => setBeatOpen(true)}
          sync={
            beatFileId
              ? {
                  state: beatLocation(beatFileId),
                  reason: beatUploadFailure(beatFileId)?.reason,
                  onRetry: () => {
                    if (cloud.stage !== 'signed-in') {
                      onNotify('Sign in to send the beat to your account')
                      return
                    }
                    onNotify('Sending that beat again…')
                    void cloud.retryBeatUpload(beatFileId)
                  },
                }
              : undefined
          }
        />

        <div className="rule-with-dot" aria-hidden><span /><i /><span /></div>

        <div className="sections">
          {song.sections.map((section, sectionIndex) => {
            const scheme = schemes.get(section.id) ?? []
            const counts = section.lines.filter((l) => l.text.trim()).map((l) => lineSyllables(l.text))
            const avg = counts.length ? counts.reduce((a, b) => a + b, 0) / counts.length : 0
            const max = Math.max(1, ...counts)
            const bars = section.lines.filter((l) => l.text.trim()).length
            return (
              <section className="song-section" key={section.id}>
                <div className="section-head">
                  <div className="section-ident">
                    <select
                      className="section-kind-select"
                      value={section.kind}
                      onChange={(e) => {
                        const kind = e.target.value as SectionKind
                        patchSection(section.id, (s) => ({
                          ...s,
                          kind,
                          title: s.title === SECTION_LABELS[s.kind] ? SECTION_LABELS[kind] : s.title,
                        }))
                      }}
                      aria-label="Section kind"
                    >
                      {SECTION_OPTIONS.map((k) => (
                        <option key={k} value={k}>{SECTION_LABELS[k]}</option>
                      ))}
                    </select>
                    <input
                      className="section-title-input"
                      value={section.title}
                      onChange={(e) => updateSectionField(section.id, { title: e.target.value })}
                      aria-label="Section title"
                      spellCheck={false}
                    />
                  </div>
                  <div className="section-meta">
                    {bars} bar{bars === 1 ? '' : 's'}
                    {counts.length > 0 && <> · avg {Math.round(avg)} syl</>}
                  </div>
                  <div className="section-actions">
                    <button className="ghost-btn sm" onClick={() => addLine(section.id)}>
                      <Plus size={13} /> Bar
                    </button>
                    <button
                      className="icon-mini"
                      onClick={(e) => {
                        e.stopPropagation()
                        setSectionMenu(sectionMenu === section.id ? null : section.id)
                      }}
                      aria-label="Section menu"
                    >
                      <MoreHorizontal size={15} />
                    </button>
                    {sectionMenu === section.id && (
                      <div className="card-menu section-menu" ref={sectionMenuRef} onClick={(e) => e.stopPropagation()}>
                        <label className="menu-field">
                          Target syllables
                          <input
                            type="number"
                            min={4}
                            max={32}
                            value={section.target}
                            onChange={(e) => updateSectionField(section.id, { target: Number(e.target.value) || 12 })}
                          />
                        </label>
                        <button disabled={sectionIndex === 0} onClick={() => { moveSection(section.id, -1); setSectionMenu(null) }}>Move section up</button>
                        <button disabled={sectionIndex === song.sections.length - 1} onClick={() => { moveSection(section.id, 1); setSectionMenu(null) }}>Move section down</button>
                        <button onClick={() => duplicateSection(section.id)}>Duplicate section</button>
                        <button
                          className="danger"
                          onClick={() => {
                            if (pendingSectionDelete === section.id) deleteSection(section.id)
                            else setPendingSectionDelete(section.id)
                          }}
                        >
                          {pendingSectionDelete === section.id ? 'Tap again to delete' : 'Delete section'}
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div className="lines">
                  {section.lines.map((line, index) => (
                    <LineRow
                      cloud={cloud}
                      key={line.id}
                      line={line}
                      index={index}
                      sectionId={section.id}
                      song={song}
                      settings={settings}
                      families={families}
                      prevText={section.lines[index - 1]?.text ?? ''}
                      schemeLetter={scheme[index]?.letter || null}
                      avgSyllables={avg}
                      maxSyllables={max}
                      active={activeLineId === line.id}
                      dragging={dragLine === line.id}
                      dropHint={dropLine?.lineId === line.id ? (dropLine.after ? 'after' : 'before') : null}
                      onGrab={(event) => beginLineDrag(event, section.id, line.id)}
                      onMove={(dir) => nudgeLine(section.id, line.id, dir)}
                      registerRef={registerRef}
                      onFocus={() => setActiveLineId(line.id)}
                      onChangeText={(text) => patchLine(section.id, line.id, { text })}
                      onUpdateLine={(patch) => patchLine(section.id, line.id, patch)}
                      onSplit={(start, end) => splitLine(section.id, line.id, start, end)}
                      onPasteLines={(lines) => pasteLines(section.id, line.id, lines)}
                      onDeleteEmpty={() => removeLine(section.id, line.id)}
                      onNavigate={(dir) => navigateLine(section.id, line.id, dir)}
                      onOpenWord={setWordTarget}
                      onDelete={() => removeLine(section.id, line.id)}
                      onSaveToVault={() => onAddSnippet(line.text)}
                      onNotify={onNotify}
                    />
                  ))}
                </div>
                <button className="add-bar-link" onClick={() => addLine(section.id)}>
                  <Plus size={13} /> Add a bar
                </button>
              </section>
            )
          })}
        </div>

        <button className="add-section-btn" onClick={addSection}>
          <Plus size={15} /> Add a section
        </button>

        <footer className="paper-footer">
          <div className="footer-stats">
            <span>{totalSyllables} syllables</span>
            <span>·</span>
            <span>{filledBars} bars</span>
            <span>·</span>
            <span>edited {formatRelative(song.updatedAt)}</span>
          </div>
          <p>
            Double-click a word for rhymes, swaps and multis. Syllable glyphs sit to the right of
            every bar; the strip underneath shows drift from this section's average.
          </p>
          <div className="footer-badges">
            {streak > 0 && <span><Flame size={12} /> {streak}-day streak</span>}
            <span><CloudOff size={12} /> Local only</span>
            <span><Check size={12} /> Autosaved</span>
          </div>
        </footer>
      </main>

      {beatOpen && beatView && song.beat && (
        <div className="beat-embed" role="dialog" aria-label="Beat player">
          <div className="beat-embed-head">
            <span>
              <Music2 size={12} /> {beatProviderLabel(song.beat.provider)} beat
            </span>
            {beatLink && (
              <a href={beatLink} target="_blank" rel="noopener noreferrer">Open page</a>
            )}
            <button onClick={() => setBeatOpen(false)} aria-label="Close beat player">
              <X size={14} />
            </button>
          </div>
          <iframe
            key={beatView.src}
            src={beatView.src}
            title={`${beatProviderLabel(song.beat.provider)} beat`}
            height={beatView.height}
            allow="autoplay; encrypted-media; clipboard-write; picture-in-picture"
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
          />
          {beatView.framed && (
            <p className="beat-embed-note">
              Press play in the page above — {beatProviderLabel(song.beat.provider)} only gives its
              own player to the producer who sells the beat.
            </p>
          )}
        </div>
      )}

      <div className="dock">
        <button
          className={`dock-beat ${playing || beatOpen ? 'is-on' : ''}`}
          onClick={toggleBeat}
          title={
            playing || beatOpen
              ? 'Stop the beat'
              : song.beat
                ? song.beat.provider === 'file'
                  ? 'Play the beat file'
                  : `Play the ${beatProviderLabel(song.beat.provider)} beat here`
                : 'Play the synth beat'
          }
        >
          {playing || beatOpen ? <Pause size={16} /> : <Play size={16} />}
          <span>{playing || beatOpen ? 'Stop' : 'Beat'}</span>
        </button>
        <div className="dock-tempo">
          <BpmInput value={song.bpm} onChange={(bpm) => setTempo({ bpm })} />
          <span>BPM</span>
          <button className="tap-btn" onClick={tapTempo} title="Tap tempo">TAP</button>
        </div>
        <span className="dock-sep" />
        <button
          className="dock-btn"
          onClick={cycleRhymeMode}
          title="Cycle rhyme colour mode"
          aria-label={`Rhyme colouring: ${settings.rhymeMode}`}
        >
          <Palette size={16} />
          <span className="dock-mode-label">{settings.rhymeMode === 'off' ? 'No colour' : settings.rhymeMode}</span>
        </button>
        <button className="dock-btn" onClick={() => openTools('rhyme')} title="Studio tools" aria-label="Studio tools">
          <LayoutGrid size={16} /> <span>Tools</span>
        </button>
        <button
          className="dock-btn booth-btn"
          onClick={() => setPrompterOpen(true)}
          title="Booth teleprompter"
          aria-label="Booth teleprompter"
        >
          <MonitorPlay size={16} /> <span>Booth</span>
        </button>
      </div>

      <WordDrawer
        target={wordTarget}
        genre={song.genre}
        rhymeSource={settings.rhymeSource}
        rhymeSiteUrl={settings.rhymeSiteUrl}
        onClose={() => setWordTarget(null)}
        onApply={applyWord}
      />

      <Tools
        open={toolsOpen}
        initialTab={toolsTab}
        song={song}
        settings={settings}
        genre={song.genre}
        dark={resolvedTheme === 'dark'}
        snippets={snippets}
        onClose={() => setToolsOpen(false)}
        onUpdateSong={onUpdateSong}
        onNotify={onNotify}
        onJumpToLine={jumpToLine}
        onAddSnippet={onAddSnippet}
        onRemoveSnippet={onRemoveSnippet}
        onSyncAudio={() => void cloud.syncNow()}
      />

      <HistorySheet
        open={historyOpen}
        songId={song.id}
        songTitle={song.title}
        onClose={() => setHistoryOpen(false)}
        onRestore={onRestoreVersion}
        onSaveNow={onSaveVersion}
        onNotify={onNotify}
      />

      <SongDetails
        open={detailsOpen}
        song={song}
        onClose={() => setDetailsOpen(false)}
        onUpdateSong={onUpdateSong}
        onNotify={onNotify}
      />

      <SongTakeSheet
        open={songTakesOpen}
        song={song}
        settings={settings}
        cloud={cloud}
        onClose={() => setSongTakesOpen(false)}
        onUpdateSong={onUpdateSong}
        onNotify={onNotify}
      />

      <ShareSheet
        key={song.id}
        open={shareOpen}
        song={song}
        cloud={cloud}
        onClose={() => setShareOpen(false)}
        onNotify={onNotify}
      />

      <SettingsSheet
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        lexicon={lexicon}
        onUpdate={setTempo}
        onUpdateLexicon={onUpdateLexicon}
        onImportBackup={onImportBackup}
        onExportBackup={onExportBackup}
        onNotify={onNotify}
        onDeleteAll={onDeleteAllSongs}
        hasSongs
      />

      {prompterOpen && (
        <Teleprompter song={song} settings={settings} onClose={() => setPrompterOpen(false)} />
      )}
    </div>
  )
}
