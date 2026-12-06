import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import {
  Cloud, CloudOff, ExternalLink, Flame, Folder, Globe, GripVertical, ImageOff, ListFilter, Moon,
  MoreHorizontal, Music2, Pencil, Plus, RotateCcw, Search, Settings as SettingsIcon, Sun, Trash2,
  Upload, X,
} from 'lucide-react'
import type { Settings, Song, Genre } from '../types'
import { DEFAULT_FOLDER, GENRE_LABELS, GENRE_OPTIONS, lineCount, todayKey } from '../types'
import { formatRelative, greeting } from '../lib/storage'
import type { CloudControl } from '../lib/cloud/useCloudSync'
import { publicUrl } from '../lib/cloud/sharing'
import { BpmInput, IconButton, Sheet, WaveMark, useMenuPlacement } from './ui'
import { SongArt } from './SongArt'
import SettingsSheet from './SettingsSheet'
import CloudSheet from './CloudSheet'

type SortKey = 'updated' | 'created' | 'title' | 'lines'

interface Props {
  songs: Song[]
  folders: string[]
  settings: Settings
  lexicon: Record<string, string>
  streak: number
  streakDays: string[]
  resolvedTheme: string
  onCreateSong: (opts: { title: string; folder: string; genre: Genre; bpm: number; key?: string }) => void
  onOpenSong: (id: string) => void
  onRenameSong: (id: string, title: string) => void
  onMoveSong: (id: string, folder: string) => void
  onCreateFolder: (name: string) => void
  onRenameFolder: (from: string, to: string) => void
  onDeleteFolder: (name: string) => void
  onReorderFolders: (folders: string[]) => void
  onDeleteSong: (id: string) => void
  onRestoreSong: (id: string) => void
  onPurgeSong: (id: string) => void
  onDuplicateSong: (id: string) => void
  onUpdateSettings: (patch: Partial<Settings>) => void
  onUpdateLexicon: (lexicon: Record<string, string>) => void
  onImportBackup: (text: string) => void
  onExportBackup: () => void
  onDeleteAllSongs: () => void
  onNotify: (msg: string) => void
  onToggleTheme: () => void
  cloud: CloudControl
}

const snippetOf = (song: Song) => {
  const words = song.sections
    .flatMap((s) => s.lines)
    .map((l) => l.text.trim())
    .filter(Boolean)
  return words.slice(0, 2).join(' · ')
}

export default function Home(props: Props) {
  const {
    songs, folders, settings, lexicon, streak, streakDays, resolvedTheme, onCreateSong, onOpenSong,
    onRenameSong, onMoveSong, onCreateFolder, onRenameFolder, onDeleteFolder, onReorderFolders,
    onDeleteSong, onRestoreSong, onPurgeSong,
    onDuplicateSong, onUpdateSettings, onUpdateLexicon, onImportBackup, onExportBackup,
    onDeleteAllSongs, onNotify, onToggleTheme, cloud,
  } = props

  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<SortKey>('updated')
  const [filter, setFilter] = useState<string>('all')
  const [createOpen, setCreateOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [menuId, setMenuId] = useState<string | null>(null)
  // Only one card menu is open at a time, so one ref serves the card at the foot
  // of the library too, where the list used to run past the bottom of the screen.
  const cardMenuRef = useMenuPlacement<HTMLDivElement>(menuId !== null)
  const [renameId, setRenameId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [pendingPurge, setPendingPurge] = useState<string | null>(null)
  const [cloudOpen, setCloudOpen] = useState(false)
  const [groupOpen, setGroupOpen] = useState(false)
  const [groupName, setGroupName] = useState('')
  const [manageOpen, setManageOpen] = useState(false)
  const [editGroup, setEditGroup] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [armedDelete, setArmedDelete] = useState<string | null>(null)
  const [published, setPublished] = useState<Record<string, string>>({})
  const [armedTakeDown, setArmedTakeDown] = useState<string | null>(null)
  const [takingDown, setTakingDown] = useState<string | null>(null)
  const importRef = useRef<HTMLInputElement>(null)
  const stripRef = useRef<HTMLDivElement>(null)

  // The strip holds every group on one line, so on a desktop it runs past the
  // edge. A wheel is vertical and the strip is horizontal, so a vertical wheel
  // over it scrolls the strip — until it reaches an end, where it is handed back
  // to the page. Registered natively because React's wheel listener is passive.
  useEffect(() => {
    const strip = stripRef.current
    if (!strip) return
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey) return
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
      const max = strip.scrollWidth - strip.clientWidth
      if (max <= 0) return
      const next = strip.scrollLeft + event.deltaY
      if ((next < 0 && strip.scrollLeft <= 0) || (next > max && strip.scrollLeft >= max)) return
      event.preventDefault()
      strip.scrollLeft = Math.min(max, Math.max(0, next))
    }
    strip.addEventListener('wheel', onWheel, { passive: false })
    return () => strip.removeEventListener('wheel', onWheel)
    // The strip only exists once the library has songs, so re-run when it appears.
  }, [songs.length])

  // Groups sit in a list, so their order is the list's own order. A drag writes
  // that order back; refs carry the live gesture and state only paints the drop
  // line, because a pointermove is far faster than a render.
  const groupDrag = useRef<{ from: string; startX: number; startY: number; moved: boolean; mouse: boolean } | null>(null)
  const groupDrop = useRef<{ name: string; after: boolean } | null>(null)
  const [dragGroup, setDragGroup] = useState<string | null>(null)
  const [dropGroup, setDropGroup] = useState<{ name: string; after: boolean } | null>(null)

  const reorderGroups = (from: string, to: string, after: boolean) => {
    if (from === to) return
    const next = folders.filter((f) => f !== from)
    const index = next.indexOf(to)
    if (index < 0) return
    next.splice(index + (after ? 1 : 0), 0, from)
    onReorderFolders(next)
  }

  const moveGroup = (name: string, dir: -1 | 1) => {
    const index = folders.indexOf(name)
    const target = index + dir
    if (index < 0 || target < 0 || target >= folders.length) return
    const next = [...folders]
    const [item] = next.splice(index, 1)
    next.splice(target, 0, item)
    onReorderFolders(next)
  }

  const beginGroupDrag = (event: ReactPointerEvent, name: string) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    groupDrag.current = {
      from: name,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      mouse: event.pointerType === 'mouse',
    }
  }

  useEffect(() => {
    const move = (event: PointerEvent) => {
      const drag = groupDrag.current
      if (!drag) return
      if (!drag.moved) {
        if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 6) return
        drag.moved = true
        setDragGroup(drag.from)
      }
      if (drag.mouse) event.preventDefault()
      const row = (document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null)
        ?.closest<HTMLElement>('[data-group-row]')
      const name = row?.dataset.groupRow
      if (!row || !name || name === drag.from) {
        groupDrop.current = null
        setDropGroup(null)
        return
      }
      const rect = row.getBoundingClientRect()
      const hint = { name, after: event.clientY > rect.top + rect.height / 2 }
      groupDrop.current = hint
      setDropGroup(hint)
    }
    const finish = () => {
      const drag = groupDrag.current
      const drop = groupDrop.current
      groupDrag.current = null
      groupDrop.current = null
      setDragGroup(null)
      setDropGroup(null)
      if (drag?.moved && drop) reorderGroups(drag.from, drop.name, drop.after)
    }
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      groupDrag.current = null
      groupDrop.current = null
      setDragGroup(null)
      setDropGroup(null)
    }
    window.addEventListener('pointermove', move, { passive: false })
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
    window.addEventListener('keydown', cancel)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      window.removeEventListener('keydown', cancel)
    }
  }, [folders, onReorderFolders])

  // A reset link signs you in; ask for the new password instead of leaving you
  // at the library wondering why the link "did nothing".
  useEffect(() => {
    if (cloud.recovery) setCloudOpen(true)
  }, [cloud.recovery])

  // The library is the one place that shows every song at once, so it asks for
  // every live page in a single call rather than one per card.
  useEffect(() => {
    if (cloud.stage !== 'signed-in' || cloud.otherAccount) {
      setPublished({})
      return
    }
    let alive = true
    void cloud.sharing
      .published()
      .then((list) => {
        if (!alive) return
        const next: Record<string, string> = {}
        for (const page of list) next[page.songId] = page.slug
        setPublished(next)
      })
      .catch(() => {
        // Without the index the cards simply lose their marker; sharing still works.
      })
    return () => {
      alive = false
    }
  }, [cloud.stage, cloud.otherAccount, cloud.sharing])

  // Purged songs are tombstones: they keep the library honest across devices but
  // never show up as a song again.
  const live = songs.filter((s) => !s.purgedAt)
  const active = live.filter((s) => !s.deletedAt)
  const deleted = live.filter((s) => s.deletedAt)

  const visible = useMemo(() => {
    let list = filter === 'trash' ? deleted : active
    if (filter !== 'all' && filter !== 'trash') list = list.filter((s) => s.folder === filter)
    if (query.trim()) {
      const q = query.toLowerCase()
      list = list.filter(
        (s) =>
          s.title.toLowerCase().includes(q) ||
          s.topic.toLowerCase().includes(q) ||
          s.sections.some((sec) => sec.lines.some((l) => l.text.toLowerCase().includes(q))),
      )
    }
    const sorted = [...list]
    sorted.sort((a, b) => {
      if (sort === 'title') return a.title.localeCompare(b.title)
      if (sort === 'created') return b.createdAt - a.createdAt
      if (sort === 'lines') return lineCount(b) - lineCount(a)
      return b.updatedAt - a.updatedAt
    })
    return sorted
  }, [active, deleted, filter, query, sort])

  const openRename = (song: Song) => {
    setRenameId(song.id)
    setRenameValue(song.title)
    setMenuId(null)
  }

  // Creating a group also selects it: an empty folder is the next thing you fill,
  // so landing straight in it saves a second tap.
  const createGroup = () => {
    const name = groupName.trim()
    if (!name) return
    onCreateFolder(name)
    setGroupName('')
    setGroupOpen(false)
    setFilter(name)
  }

  const commitRename = () => {
    const from = editGroup
    const next = editName.trim()
    setEditGroup(null)
    if (!from || !next || next === from) return
    onRenameFolder(from, next)
    if (filter === from) setFilter(next)
  }

  const removeGroup = (name: string) => {
    onDeleteFolder(name)
    setArmedDelete(null)
    if (filter === name) setFilter('all')
  }

  // Two taps, like deleting a song forever: taking a page down retires its link.
  const takeDownPage = async (song: Song) => {
    if (takingDown) return
    if (armedTakeDown !== song.id) {
      setArmedTakeDown(song.id)
      return
    }
    setArmedTakeDown(null)
    setTakingDown(song.id)
    try {
      const retired = await cloud.sharing.takeDown(song.id)
      if (!retired) {
        onNotify('Only someone who can edit this song can take its page down.')
        return
      }
      setPublished((current) => {
        const next = { ...current }
        delete next[song.id]
        return next
      })
      onNotify('Public page taken down')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'The page could not be taken down.')
    } finally {
      setTakingDown(null)
    }
  }

  const cloudLabel =
    cloud.stage === 'loading'
      ? 'Checking account…'
      : cloud.stage === 'signed-out'
        ? 'Sign in to sync'
        : cloud.otherAccount
          ? 'Choose account'
          : cloud.status === 'syncing'
            ? 'Syncing…'
            : cloud.status === 'error'
              ? 'Sync issue'
              : cloud.status === 'offline'
                ? 'Offline'
                : 'Synced'
  const cloudTone =
    cloud.status === 'error' || cloud.otherAccount
      ? 'is-error'
      : cloud.status === 'syncing'
        ? 'is-syncing'
        : ''

  return (
    <div className="home page">
      <header className="home-head">
        <div className="home-identity">
          <div className="greeting">{greeting()}</div>
          <div className="home-wordmark">
            <span className="logo-wave"><WaveMark /></span>
            <h1>Flowstate</h1>
          </div>
          <div className="home-sub">
            {active.length === 0 ? 'A blank page, ready when you are' : `${active.length} song${active.length === 1 ? '' : 's'}`}
            {streak > 0 && (
              <span className="streak">
                <Flame size={13} strokeWidth={1.8} /> {streak} day{streak === 1 ? '' : 's'}
              </span>
            )}
            {cloud.configured && (
              <button
                className={`sync-pill ${cloudTone}`}
                onClick={() => setCloudOpen(true)}
                title={
                  cloud.otherAccount
                    ? 'This device’s songs were last synced to another account'
                    : cloud.email
                      ? `Signed in as ${cloud.email}`
                      : 'Sync your songs across devices'
                }
              >
                {cloud.stage === 'signed-in' ? <Cloud size={13} /> : <CloudOff size={13} />}
                <span>{cloudLabel}</span>
              </button>
            )}
          </div>
        </div>
        <div className="head-actions">
          <IconButton onClick={onToggleTheme} title={resolvedTheme === 'dark' ? 'Light theme' : 'Dark theme'} aria-label="Toggle theme">
            {resolvedTheme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </IconButton>
          <IconButton onClick={() => importRef.current?.click()} title="Import backup" aria-label="Import backup">
            <Upload size={18} />
          </IconButton>
          <IconButton onClick={() => setSettingsOpen(true)} title="Settings" aria-label="Settings">
            <SettingsIcon size={18} />
          </IconButton>
          <input
            ref={importRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={async (e) => {
              const file = e.target.files?.[0]
              if (!file) return
              try {
                onImportBackup(await file.text())
              } catch (err) {
                onNotify(err instanceof Error ? err.message : 'Could not read that backup')
              }
              e.target.value = ''
            }}
          />
        </div>
      </header>

      {streakDays.length > 0 && <StreakCalendar days={streakDays} />}

      {(active.length > 0 || deleted.length > 0) && (
        <>
          <div className="library-tools">
            <label className="search-field">
              <Search size={16} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search songs and lines"
                aria-label="Search songs"
              />
              {query && (
                <button type="button" onClick={() => setQuery('')} aria-label="Clear search">
                  <X size={14} />
                </button>
              )}
            </label>
            <label className="sort-control">
              <ListFilter size={15} />
              <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sort songs">
                <option value="updated">Recent</option>
                <option value="created">Created</option>
                <option value="title">Title</option>
                <option value="lines">Longest</option>
              </select>
            </label>
          </div>
          <div className="group-strip">
            <div className="group-strip-head">
              <span className="eyebrow">Groups</span>
              <div className="group-strip-actions">
                <button className="ghost-btn sm" onClick={() => setGroupOpen(true)} title="New album or EP">
                  <Plus size={13} /> New
                </button>
                <button className="ghost-btn sm" onClick={() => setManageOpen(true)}>
                  <Pencil size={13} /> Manage
                </button>
              </div>
            </div>
            <div className="folder-row" ref={stripRef}>
              <button className={`chip ${filter === 'all' ? 'is-on' : ''}`} onClick={() => setFilter('all')}>
                All <span className="chip-count">{active.length}</span>
              </button>
              {folders.map((f) => {
                const count = active.filter((s) => s.folder === f).length
                return (
                  <button
                    key={f}
                    className={`chip folder-chip ${filter === f ? 'is-on' : ''}`}
                    onClick={() => setFilter(f)}
                    title={`${f} · ${count} song${count === 1 ? '' : 's'}`}
                  >
                    <Folder size={12} /> {f} <span className="chip-count">{count}</span>
                  </button>
                )
              })}
              {deleted.length > 0 && (
                <button className={`chip trash-chip ${filter === 'trash' ? 'is-on' : ''}`} onClick={() => setFilter('trash')}>
                  <Trash2 size={12} /> Trash · {deleted.length}
                </button>
              )}
            </div>
          </div>
        </>
      )}

      {visible.length === 0 ? (
        <div className="home-stage">
          {query || filter !== 'all' ? (
            <div className="empty-library">
              <h2>Nothing here yet</h2>
              <p>No songs match that search or folder.</p>
              <button className="ghost-btn" onClick={() => { setQuery(''); setFilter('all') }}>
                Clear filters
              </button>
            </div>
          ) : active.length === 0 && deleted.length === 0 ? (
            <div className="home-empty">
              <div className="empty-orbit" aria-hidden>
                <WaveMark />
              </div>
              <h2>A quiet place to write.</h2>
              <p>
                Rhymes light up as you type, syllables stay honest, and every take stays
                on this device. No account needed, no ads, no tracking.
              </p>
              <button className="primary-btn" onClick={() => setCreateOpen(true)}>
                <Plus size={17} /> Start a song
              </button>
              <div className="empty-feats">
                <span>Live rhyme colour</span>
                <span>·</span>
                <span>Syllable grid</span>
                <span>·</span>
                <span>Beats</span>
                <span>·</span>
                <span>Takes</span>
                <span>·</span>
                <span>Teleprompter</span>
              </div>
            </div>
          ) : (
            <div className="empty-library">
              <h2>Nothing here</h2>
              <p>
                No songs in this group yet. Open a song and use its menu to move it into this
                album, EP or single, or pick the group when you start a new one.
              </p>
            </div>
          )}
        </div>
      ) : (
        <div className="song-grid">
          {visible.map((song) => {
            const isTrash = !!song.deletedAt
            const publishedSlug = isTrash ? null : published[song.id]
            return (
              <article
                key={song.id}
                className={`song-card ${isTrash ? 'is-trash' : ''} ${menuId === song.id ? 'is-menu-open' : ''}`}
                onClick={() => !isTrash && onOpenSong(song.id)}
                tabIndex={0}
                onKeyDown={(e) => {
                  if (!isTrash && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault()
                    onOpenSong(song.id)
                  }
                }}
              >
                <div className="card-top">
                  <div className={`song-note ${song.cover ? 'has-art' : ''}`} aria-hidden>
                    <SongArt
                      cover={song.cover}
                      fallback={<Music2 size={19} strokeWidth={1.7} />}
                      missing={<span className="art-elsewhere"><ImageOff size={18} strokeWidth={1.7} /></span>}
                    />
                  </div>
                  <div className="song-titles">
                    <h2>{song.title || 'Untitled song'}</h2>
                    <div className="song-meta">
                      {isTrash ? 'In trash' : `Edited ${formatRelative(song.updatedAt)}`} · {song.folder}
                    </div>
                  </div>
                  {!isTrash && (
                    <button
                      className="card-menu-btn"
                      aria-label="Song menu"
                      onClick={(e) => { e.stopPropagation(); setMenuId(menuId === song.id ? null : song.id) }}
                    >
                      <MoreHorizontal size={18} />
                    </button>
                  )}
                </div>
                <p className="song-snippet">{snippetOf(song) || 'Tap to begin writing…'}</p>
                {publishedSlug && (
                  <div
                    className="published-row"
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                  >
                    <span className="published-pill">
                      <Globe size={12} /> Live page
                    </span>
                    <div className="published-actions">
                      <a
                        className="link-btn"
                        href={publicUrl(publishedSlug)}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Open the public page for ${song.title || 'this song'}`}
                      >
                        <ExternalLink size={12} /> Open
                      </a>
                      <button
                        className={`ghost-btn sm danger ${armedTakeDown === song.id ? 'is-armed' : ''}`}
                        disabled={takingDown === song.id}
                        onClick={() => void takeDownPage(song)}
                        aria-label={`Take down the public page for ${song.title || 'this song'}`}
                      >
                        {takingDown === song.id
                          ? 'Taking down…'
                          : armedTakeDown === song.id
                            ? 'Confirm take down'
                            : 'Take down'}
                      </button>
                    </div>
                  </div>
                )}
                <div className="card-foot">
                  <span>{lineCount(song)} bars</span>
                  <span>
                    {song.artist ? `${song.artist} · ` : ''}{song.genre} ·{' '}
                    {song.key ? `${song.key} · ` : ''}{song.bpm} BPM
                  </span>
                </div>
                {isTrash && (
                  <div className="trash-actions" onClick={(e) => e.stopPropagation()}>
                    <button className="ghost-btn sm" onClick={() => onRestoreSong(song.id)}>
                      <RotateCcw size={13} /> Restore
                    </button>
                    <button
                      className={`ghost-btn sm danger ${pendingPurge === song.id ? 'is-armed' : ''}`}
                      onClick={() => {
                        if (pendingPurge === song.id) { onPurgeSong(song.id); setPendingPurge(null) }
                        else setPendingPurge(song.id)
                      }}
                    >
                      <Trash2 size={13} /> {pendingPurge === song.id ? 'Tap to erase' : 'Delete forever'}
                    </button>
                  </div>
                )}
                {menuId === song.id && (
                  <>
                    <div className="menu-backdrop" onClick={(e) => { e.stopPropagation(); setMenuId(null) }} />
                    <div className="card-menu" ref={cardMenuRef} onClick={(e) => e.stopPropagation()} role="menu">
                      <button role="menuitem" onClick={() => openRename(song)}>Rename</button>
                      <button role="menuitem" onClick={() => { onDuplicateSong(song.id); setMenuId(null) }}>Duplicate</button>
                      {folders.filter((f) => f !== song.folder).map((f) => (
                        <button key={f} role="menuitem" onClick={() => { onMoveSong(song.id, f); setMenuId(null) }}>
                          Move to {f}
                        </button>
                      ))}
                      <button role="menuitem" className="danger" onClick={() => { onDeleteSong(song.id); setMenuId(null) }}>
                        Move to trash
                      </button>
                    </div>
                  </>
                )}
              </article>
            )
          })}
        </div>
      )}

      <button className="fab" onClick={() => setCreateOpen(true)}>
        <Plus size={20} /> Create
      </button>

      <Sheet
        open={manageOpen}
        onClose={() => { setManageOpen(false); setEditGroup(null); setArmedDelete(null) }}
        className="dialog-sm"
        label="Manage groups"
      >
        <div className="sheet-head">
          <div>
            <span className="eyebrow">Groups</span>
            <h2>Reorder, rename or remove</h2>
          </div>
          <IconButton onClick={() => { setManageOpen(false); setEditGroup(null) }} aria-label="Close">
            <X size={16} />
          </IconButton>
        </div>
        <div className="details-body">
          <p className="tool-note">
            Drag a group by its handle — or focus the handle and use the arrow keys — to choose
            the order the filters appear in. Renaming renames it on every song inside it, and
            removing one moves its songs back to {DEFAULT_FOLDER}, so nothing is lost.
          </p>
          <div className="group-manage">
            {folders.map((f) => {
              const count = active.filter((s) => s.folder === f).length
              return (
                <div
                  className={[
                    'group-manage-row',
                    dragGroup === f ? 'is-dragging' : '',
                    dropGroup?.name === f ? (dropGroup.after ? 'is-drop-after' : 'is-drop-before') : '',
                  ].join(' ').trim()}
                  key={f}
                  data-group-row={f}
                  onPointerDown={(event) => {
                    if (event.pointerType !== 'mouse') return
                    if ((event.target as HTMLElement).closest('button, input, select, a')) return
                    beginGroupDrag(event, f)
                  }}
                >
                  <button
                    type="button"
                    className="group-grip"
                    aria-label={`Reorder ${f}`}
                    title="Drag to reorder · arrow keys also move it"
                    onPointerDown={(event) => beginGroupDrag(event, f)}
                    onKeyDown={(event) => {
                      if (event.key === 'ArrowUp') { event.preventDefault(); moveGroup(f, -1) }
                      if (event.key === 'ArrowDown') { event.preventDefault(); moveGroup(f, 1) }
                    }}
                  >
                    <GripVertical size={13} />
                  </button>
                  {editGroup === f ? (
                    <input
                      autoFocus
                      className="text-input"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitRename()
                        if (e.key === 'Escape') setEditGroup(null)
                      }}
                      aria-label={`Rename ${f}`}
                    />
                  ) : (
                    <span className="group-manage-name"><Folder size={13} /> {f}</span>
                  )}
                  <span className="group-manage-count">{count}</span>
                  {f === DEFAULT_FOLDER ? (
                    <span className="group-manage-builtin">built in</span>
                  ) : editGroup === f ? (
                    <div className="group-manage-actions">
                      <button className="ghost-btn sm" onClick={commitRename}>Save</button>
                      <button className="ghost-btn sm" onClick={() => setEditGroup(null)}>Cancel</button>
                    </div>
                  ) : (
                    <div className="group-manage-actions">
                      <button
                        className="icon-mini"
                        aria-label={`Rename ${f}`}
                        onClick={() => { setEditGroup(f); setEditName(f) }}
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        className={`ghost-btn sm danger ${armedDelete === f ? 'is-armed' : ''}`}
                        onClick={() => (armedDelete === f ? removeGroup(f) : setArmedDelete(f))}
                      >
                        <Trash2 size={13} /> {armedDelete === f ? 'Tap again' : 'Remove'}
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </Sheet>

      <Sheet open={groupOpen} onClose={() => setGroupOpen(false)} className="dialog-sm" label="New album or EP">
        <div className="dialog">
          <div className="dialog-heading">
            <div>
              <span className="eyebrow">Group</span>
              <h2>New album or EP</h2>
            </div>
            <IconButton onClick={() => setGroupOpen(false)} aria-label="Close"><X size={17} /></IconButton>
          </div>
          <p className="tool-note">
            A group is a folder for the songs that belong to one record. Songs moved into it are
            listed together here, and the group name is what you see on their cards.
          </p>
          <input
            autoFocus
            className="text-input"
            placeholder="e.g. Midnight Tapes"
            value={groupName}
            onChange={(e) => setGroupName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') createGroup() }}
          />
          <div className="dialog-actions">
            <button className="ghost-btn" onClick={() => setGroupOpen(false)}>Cancel</button>
            <button className="primary-btn" disabled={!groupName.trim()} onClick={createGroup}>
              <Plus size={16} /> Create group
            </button>
          </div>
        </div>
      </Sheet>

      <CreateSongDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        folders={folders}
        defaultBpm={settings.bpm}
        onCreate={(opts) => { onCreateSong(opts); setCreateOpen(false) }}
      />

      <Sheet open={renameId !== null} onClose={() => setRenameId(null)} className="dialog-sm" label="Rename song">
        <div className="dialog">
          <h2>Rename song</h2>
          <input
            autoFocus
            className="text-input"
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && renameId) {
                onRenameSong(renameId, renameValue.trim() || 'Untitled song')
                setRenameId(null)
              }
            }}
          />
          <div className="dialog-actions">
            <button className="ghost-btn" onClick={() => setRenameId(null)}>Cancel</button>
            <button
              className="primary-btn"
              onClick={() => {
                if (renameId) onRenameSong(renameId, renameValue.trim() || 'Untitled song')
                setRenameId(null)
              }}
            >
              Save
            </button>
          </div>
        </div>
      </Sheet>

      <SettingsSheet
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        lexicon={lexicon}
        onUpdate={onUpdateSettings}
        onUpdateLexicon={onUpdateLexicon}
        onImportBackup={onImportBackup}
        onExportBackup={onExportBackup}
        onNotify={onNotify}
        onDeleteAll={onDeleteAllSongs}
        hasSongs={songs.filter((s) => !s.deletedAt && !s.purgedAt).length > 0}
      />

      <CloudSheet
        open={cloudOpen}
        onClose={() => setCloudOpen(false)}
        cloud={cloud}
        onExportBackup={onExportBackup}
      />
    </div>
  )
}

function StreakCalendar({ days }: { days: string[] }) {
  const set = useMemo(() => new Set(days), [days])
  const weeks = 5
  const today = new Date()
  const mondayOffset = (today.getDay() + 6) % 7
  const start = new Date(today)
  start.setDate(today.getDate() - mondayOffset - (weeks - 1) * 7)
  const cells = Array.from({ length: weeks * 7 }, (_, index) => {
    const date = new Date(start)
    date.setDate(start.getDate() + index)
    const key = todayKey(date)
    return {
      key,
      active: set.has(key),
      future: date.getTime() > today.getTime(),
      label: date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
    }
  })
  const written = days.slice(-35).length

  return (
    <div className="streak-calendar" aria-label={`Writing streak: ${written} days in the last five weeks`}>
      <div className="streak-grid" role="img">
        {cells.map((cell) => (
          <span
            key={cell.key}
            className={`streak-day ${cell.active ? 'is-on' : ''} ${cell.future ? 'is-future' : ''}`}
            title={`${cell.label}${cell.active ? ' — wrote' : ''}`}
          />
        ))}
      </div>
      <div className="streak-copy">
        <span>Last five weeks</span>
        <em>{written} day{written === 1 ? '' : 's'} with the pen moving</em>
      </div>
    </div>
  )
}

function CreateSongDialog({
  open, onClose, folders, defaultBpm, onCreate,
}: {
  open: boolean
  onClose: () => void
  folders: string[]
  defaultBpm: number
  onCreate: (opts: { title: string; folder: string; genre: Genre; bpm: number; key?: string }) => void
}) {
  const [title, setTitle] = useState('')
  const [folder, setFolder] = useState('Drafts')
  const [genre, setGenre] = useState<Genre>('hiphop')
  const [bpm, setBpm] = useState(defaultBpm)
  const [songKey, setSongKey] = useState('')

  const submit = () => {
    onCreate({
      title: title.trim() || 'Untitled song',
      folder: folder.trim() || 'Drafts',
      genre,
      bpm,
      key: songKey.trim() || undefined,
    })
    setTitle('')
    setGenre('hiphop')
    setFolder('Drafts')
    setSongKey('')
  }

  return (
    <Sheet open={open} onClose={onClose} className="dialog-sm" label="Create a song">
      <div className="dialog">
        <div className="dialog-heading">
          <div>
            <span className="eyebrow">New song</span>
            <h2>Start with a name</h2>
          </div>
          <IconButton onClick={onClose} aria-label="Close"><X size={17} /></IconButton>
        </div>
        <input
          autoFocus
          className="text-input title-input"
          placeholder="Untitled song"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
        />
        <label className="field">
          <span className="field-label">Genre</span>
          <select
            className="select"
            value={genre}
            onChange={(e) => setGenre(e.target.value as Genre)}
            aria-label="Song genre"
          >
            {GENRE_OPTIONS.map((g) => <option key={g} value={g}>{GENRE_LABELS[g]}</option>)}
          </select>
        </label>
        <div className="field-row">
          <label className="field">
            <span className="field-label">Group</span>
            <input
              className="text-input"
              list="home-folders"
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
            />
            <datalist id="home-folders">
              {folders.map((f) => <option key={f} value={f} />)}
            </datalist>
          </label>
          <label className="field bpm-field">
            <span className="field-label">Tempo</span>
            <div className="bpm-input">
              <BpmInput className="text-input" value={bpm} onChange={setBpm} />
              <span>BPM</span>
            </div>
          </label>
          <label className="field">
            <span className="field-label">Key</span>
            <input
              className="text-input"
              placeholder="C# minor"
              value={songKey}
              onChange={(e) => setSongKey(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && submit()}
              spellCheck={false}
            />
          </label>
        </div>
        <div className="dialog-actions">
          <button className="ghost-btn" onClick={onClose}>Cancel</button>
          <button className="primary-btn" onClick={submit}><Plus size={16} /> Create song</button>
        </div>
      </div>
    </Sheet>
  )
}
