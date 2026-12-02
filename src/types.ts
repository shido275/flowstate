export type SectionKind = 'intro' | 'verse' | 'pre' | 'hook' | 'bridge' | 'outro'
/**
 * What the song is, not how the page moves: trap, drill and a sung hook are
 * styles the beat and the co-writer cover, so the genre chip names a real
 * genre instead of repeating them.
 */
export type Genre =
  | 'hiphop'
  | 'rnb'
  | 'pop'
  | 'rock'
  | 'country'
  | 'soul'
  | 'jazz'
  | 'folk'
  | 'electronic'
  | 'latin'
  | 'afrobeats'
  | 'alternative'
export type RhymeMode = 'off' | 'strict' | 'rap' | 'loose'
/**
 * Where the Rhymes tab looks a word up: the dictionary that ships with the app,
 * a site with a bigger list (several of them outside English), or an address of
 * the writer's own.
 */
export type RhymeSource =
  | 'builtin'
  | 'rhymezone'
  | 'rhymebrain'
  | 'rimas-es'
  | 'rimas-de'
  | 'rimas-fr'
  | 'rimas-it'
  | 'rimas-pt'
  | 'rimas-ca'
  | 'reimbuch'
  | 'cercarime'
  | 'custom'

/**
 * Where a song's beat lives. A marketplace or streaming page is linked by
 * address; an audio file is copied into this browser so it plays offline.
 */
export type BeatProvider = 'youtube' | 'beatstars' | 'airbit' | 'soundcloud' | 'traktrain' | 'file'

export interface BeatFile {
  /** Key of the audio blob in this browser's local store. */
  id: string
  name: string
  type: string
}

export interface SongBeat {
  provider: BeatProvider
  /** The beat's page. Absent when the beat is a file kept on this device. */
  url?: string
  file?: BeatFile
}
export type BeatStyle = 'trap' | 'drill' | 'boom' | 'lofi'
export type Theme = 'light' | 'dark' | 'system'

export interface Take {
  id: string
  name: string
  duration: number
  createdAt: number
  /**
   * Which browser recorded it. With sync on the audio follows the song, so this
   * only tells the booth whether a take has to be fetched before it can play.
   */
  device?: string
}

export interface Line {
  id: string
  text: string
  drafts: string[]
  takes: Take[]
}

export interface Section {
  id: string
  kind: SectionKind
  title: string
  target: number
  lines: Line[]
}

export interface Snippet {
  id: string
  text: string
  createdAt: number
  /** Title of the song this was lifted from, when it came from one. */
  source?: string
}

export interface CoverArt {
  /** Key of the image blob in this browser's local store. */
  id: string
  /** MIME type of the stored blob. */
  type: string
}

/** Used when a stored cover's type is missing or unusable. */
export const DEFAULT_COVER_TYPE = 'image/jpeg'

export interface Song {
  id: string
  title: string
  sections: Section[]
  /** Full-song vocal takes, recorded in the booth. */
  takes: Take[]
  folder: string
  genre: Genre
  bpm: number
  /** The musical key it is written in, e.g. "C# minor". Free text on purpose. */
  key?: string
  beatStyle: BeatStyle
  topic: string
  keywords: string[]
  notes: string
  /** Liner notes, kept as free text so old songs stay valid without them. */
  artist?: string
  album?: string
  year?: string
  producer?: string
  /** Artwork is keyed by `id`: cached on this device, copied to the account when sync is on. */
  cover?: CoverArt
  /** The beat this song was written to: a link, or a file on this device. */
  beat?: SongBeat
  createdAt: number
  updatedAt: number
  /** In the trash: still synced, restorable. */
  deletedAt?: number
  /** Erased for good: a tombstone that syncs so no other device resurrects it. */
  purgedAt?: number
}

export interface Settings {
  theme: Theme
  fontScale: number
  rhymeMode: RhymeMode
  /** Built-in dictionary or an outside site, chosen in Settings. */
  rhymeSource: RhymeSource
  /** Address template for `rhymeSource: 'custom'`; `{word}` marks the lookup. */
  rhymeSiteUrl: string
  showSyllables: boolean
  showBeatGrid: boolean
  showRhymeLetters: boolean
  ghostRhymes: boolean
  bpm: number
  beatStyle: BeatStyle
  click: boolean
  volume: number
  teleprompterSize: number
  /** The assistant is off until the writer turns it on and gives it a key. */
  aiEnabled: boolean
  /** OpenAI-compatible base address, e.g. https://api.z.ai/api/paas/v4. */
  aiEndpoint: string
  aiModel: string
  /** Kept in this browser only; requests go straight from here to the endpoint. */
  aiApiKey: string
}

export interface StreakState {
  days: string[]
  best: number
}

/** The group every song starts in, and the one a removed group falls back to. */
export const DEFAULT_FOLDER = 'Drafts'

export interface AppState {
  version: 1
  songs: Song[]
  folders: string[]
  /**
   * Group names removed on this device, with when. Folders are unioned on sync,
   * so leaving a name out is not enough: the other device would add it back.
   */
  removedFolders?: Record<string, number>
  settings: Settings
  streak: StreakState
  /** Cross-song snippet vault. */
  vault: Snippet[]
  /** User-taught pronunciations, keyed by lowercase word. */
  lexicon: Record<string, string>
  /** When each taught word was last set, so a later teach beats an earlier removal. */
  lexiconAt?: Record<string, number>
  /** Snippet ids removed here, with when. Tombstones keep removals deleted. */
  removedVault?: Record<string, number>
  /** Taught words removed here, with when. */
  removedLexicon?: Record<string, number>
}

export const SECTION_LABELS: Record<SectionKind, string> = {
  intro: 'Intro',
  verse: 'Verse',
  pre: 'Pre-Chorus',
  hook: 'Hook',
  bridge: 'Bridge',
  outro: 'Outro',
}

export const GENRE_LABELS: Record<Genre, string> = {
  hiphop: 'Hip-Hop',
  rnb: 'R&B',
  pop: 'Pop',
  rock: 'Rock',
  country: 'Country',
  soul: 'Soul',
  jazz: 'Jazz',
  folk: 'Folk',
  electronic: 'Electronic',
  latin: 'Latin',
  afrobeats: 'Afrobeats',
  alternative: 'Alternative',
}

export const SECTION_OPTIONS = Object.keys(SECTION_LABELS) as SectionKind[]
export const GENRE_OPTIONS = Object.keys(GENRE_LABELS) as Genre[]
export const BEAT_OPTIONS: { id: BeatStyle; label: string }[] = [
  { id: 'trap', label: 'Trap' },
  { id: 'drill', label: 'Drill' },
  { id: 'boom', label: 'Boom Bap' },
  { id: 'lofi', label: 'Lo-fi' },
]

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  fontScale: 1,
  rhymeMode: 'rap',
  rhymeSource: 'builtin',
  rhymeSiteUrl: '',
  showSyllables: true,
  showBeatGrid: true,
  showRhymeLetters: true,
  ghostRhymes: true,
  bpm: 90,
  beatStyle: 'trap',
  click: true,
  volume: 0.7,
  teleprompterSize: 34,
  aiEnabled: false,
  aiEndpoint: '',
  aiModel: '',
  aiApiKey: '',
}

export const uid = (): string =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 8)

export function blankLine(text = ''): Line {
  return { id: uid(), text, drafts: [], takes: [] }
}

export function blankSection(kind: SectionKind = 'verse', title?: string): Section {
  return {
    id: uid(),
    kind,
    title: title ?? SECTION_LABELS[kind],
    target: 12,
    lines: [blankLine(), blankLine(), blankLine(), blankLine()],
  }
}

export function newSong(opts: Partial<Song> = {}): Song {
  const now = Date.now()
  return {
    id: uid(),
    title: 'Untitled song',
    sections: [blankSection('verse', 'Verse 1'), blankSection('hook', 'Hook')],
    takes: [],
    folder: DEFAULT_FOLDER,
    genre: 'hiphop',
    bpm: 90,
    beatStyle: 'trap',
    topic: '',
    keywords: [],
    notes: '',
    createdAt: now,
    updatedAt: now,
    ...opts,
  }
}

export function emptyState(): AppState {
  return {
    version: 1,
    songs: [],
    folders: [DEFAULT_FOLDER, 'Singles', 'EP'],
    removedFolders: {},
    settings: { ...DEFAULT_SETTINGS },
    streak: { days: [], best: 0 },
    vault: [],
    lexicon: {},
    lexiconAt: {},
    removedVault: {},
    removedLexicon: {},
  }
}

export const todayKey = (d = new Date()): string => {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function streakCount(days: string[]): number {
  const set = new Set(days)
  const cursor = new Date()
  if (!set.has(todayKey(cursor))) cursor.setDate(cursor.getDate() - 1)
  let n = 0
  while (set.has(todayKey(cursor))) {
    n++
    cursor.setDate(cursor.getDate() - 1)
  }
  return n
}

export function lineCount(song: Song): number {
  return song.sections.reduce(
    (n, s) => n + s.lines.filter((l) => l.text.trim().length > 0).length,
    0,
  )
}
