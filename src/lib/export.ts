import type { AppState, Song } from '../types'
import { DEFAULT_COVER_TYPE } from '../types'
import { getCoverBlob, normalizeState } from './storage'
import {
  RHYME_PALETTE_DARK,
  RHYME_PALETTE_LIGHT,
  analyzeWord,
  collectFamilies,
  familyColorIndex,
} from './engine'

export function downloadBlob(blob: Blob, filename: string) {
  // A desktop shell has no download shelf, so the bytes go to the main process
  // and come back as a Save dialog instead of a silent drop.
  const bridge = window.flowstate
  if (bridge) {
    void blob
      .arrayBuffer()
      .then((data) => bridge.saveFile({ suggestedName: filename, mimeType: blob.type, data }))
      .then((result) => {
        if (!result.ok) console.error(`[flowstate] could not save ${filename}: ${result.reason ?? 'unknown'}`)
      })
      .catch((error) => console.error(`[flowstate] could not save ${filename}`, error))
    return
  }

  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}

const safeName = (title: string) =>
  (title.trim() || 'untitled-song').replace(/[^\w\d\- ]+/g, '').replace(/\s+/g, '-').toLowerCase()

/** The key reads beside the tempo, the way it does on the song header. */
function tempoTag(song: Song): string {
  return song.key ? `${song.key} · ${song.bpm} BPM` : `${song.bpm} BPM`
}

/** Credits shared by every export: who it is by, the record it is on, the beat. */
function songCreditLine(song: Song): string {
  return [
    song.artist && `by ${song.artist}`,
    song.album,
    song.year,
    song.producer && `prod. ${song.producer}`,
  ]
    .filter(Boolean)
    .join(' · ')
}

export function songToText(song: Song): string {
  const out: string[] = [song.title, '']
  const credits = songCreditLine(song)
  if (credits) out.push(credits)
  if (song.topic) out.push(`Topic: ${song.topic}`)
  out.push(`${song.sections.length} parts · ${tempoTag(song)} · free & open source`, '')
  for (const section of song.sections) {
    const lines = section.lines.map((l) => l.text.trimEnd()).filter((l) => l.trim())
    if (!lines.length) continue
    out.push(`[${section.title.toUpperCase()}]`)
    out.push(...lines)
    out.push('')
  }
  out.push('— written in Flowstate')
  return out.join('\n')
}

export function downloadSongTxt(song: Song) {
  downloadBlob(new Blob([songToText(song)], { type: 'text/plain;charset=utf-8' }), `${safeName(song.title)}.txt`)
}

export function songToMarkdown(song: Song): string {
  const out: string[] = [`# ${song.title}`, '']
  const credits = songCreditLine(song)
  if (credits) out.push(`*${credits}*`, '')
  out.push(`*${[song.genre, tempoTag(song), song.folder].join(' · ')}*`, '')
  if (song.topic) out.push(`> ${song.topic}`, '')
  for (const section of song.sections) {
    const lines = section.lines.map((l) => l.text.trim()).filter(Boolean)
    if (!lines.length) continue
    out.push(`## ${section.title}`, '')
    out.push(...lines.map((line) => `${line}  `))
    out.push('')
  }
  out.push('---', '', 'Written in Flowstate — free & open source.')
  return out.join('\n')
}

/** One bar per timestamp, at four beats a bar — a useful draft, not a sync map. */
export function songToLrc(song: Song): string {
  const beatMs = 60_000 / Math.max(40, song.bpm)
  const stamp = (ms: number) => {
    const minutes = Math.floor(ms / 60_000)
    const seconds = Math.floor((ms % 60_000) / 1000)
    const centis = Math.floor((ms % 1000) / 10)
    return `[${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centis).padStart(2, '0')}]`
  }
  const out = [`[ti:${song.title}]`, `[ar:${song.artist || 'Flowstate'}]`]
  if (song.album) out.push(`[al:${song.album}]`)
  out.push('[offset:0]')
  let at = 0
  for (const section of song.sections) {
    for (const line of section.lines) {
      const text = line.text.trim()
      if (!text) continue
      out.push(`${stamp(at)}${text}`)
      at += beatMs * 4
    }
    at += beatMs * 4
  }
  return out.join('\n')
}

export function songToJson(song: Song): string {
  return JSON.stringify(
    { app: 'flowstate', kind: 'song', exportedAt: Date.now(), song },
    null,
    2,
  )
}

export function downloadSongMarkdown(song: Song) {
  downloadBlob(new Blob([songToMarkdown(song)], { type: 'text/markdown;charset=utf-8' }), `${safeName(song.title)}.md`)
}

export function downloadSongLrc(song: Song) {
  downloadBlob(new Blob([songToLrc(song)], { type: 'text/plain;charset=utf-8' }), `${safeName(song.title)}.lrc`)
}

export function downloadSongJson(song: Song) {
  downloadBlob(new Blob([songToJson(song)], { type: 'application/json' }), `${safeName(song.title)}.json`)
}

export interface BackupArt {
  id: string
  type: string
  /** Base64 of the stored image's bytes; the file stays readable JSON. */
  data: string
}

export interface ParsedBackup {
  state: AppState
  art: BackupArt[]
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

function base64ToBlob(art: BackupArt): Blob {
  const binary = atob(art.data)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type: art.type || DEFAULT_COVER_TYPE })
}

/** The backup file: the whole state plus the artwork this device holds. */
export function backupJson(state: AppState, art: BackupArt[]): string {
  return JSON.stringify({ app: 'flowstate', exportedAt: Date.now(), ...state, art }, null, 2)
}

/**
 * A backup carries cover ids in its songs, and the images themselves beside
 * them: restoring on a clean device would otherwise leave every card empty.
 */
export async function downloadBackup(state: AppState) {
  const ids = Array.from(
    new Set(state.songs.map((song) => song.cover?.id).filter((id): id is string => !!id)),
  )
  const art: BackupArt[] = []
  for (const id of ids) {
    const blob = await getCoverBlob(id).catch(() => null)
    if (!blob) continue
    art.push({ id, type: blob.type || DEFAULT_COVER_TYPE, data: await blobToBase64(blob) })
  }
  const date = new Date().toISOString().slice(0, 10)
  // A backup is a file people email to themselves and drop in cloud folders, so
  // the model key stays out of it — it is a key, not part of the library.
  const portable: AppState = { ...state, settings: { ...state.settings, aiApiKey: '' } }
  downloadBlob(
    new Blob([backupJson(portable, art)], { type: 'application/json' }),
    `flowstate-backup-${date}.json`,
  )
}

/**
 * The images bundled in a backup, ready to write into this device's store. A
 * hand-edited or truncated file can carry one unreadable image; that entry is
 * skipped rather than failing the whole restore.
 */
export function backupArt(backup: ParsedBackup): { id: string; blob: Blob }[] {
  const art: { id: string; blob: Blob }[] = []
  for (const item of backup.art) {
    if (!item || typeof item.id !== 'string' || !item.id || typeof item.data !== 'string') continue
    try {
      art.push({ id: item.id, blob: base64ToBlob(item) })
    } catch {
      // Skip the broken picture; the lyrics are worth restoring without it.
    }
  }
  return art
}

/** The whole backup, validated through the same normalizer the local save uses. */
export function readBackup(text: string): ParsedBackup {
  const raw = JSON.parse(text) as Partial<AppState> & { songs?: Song[]; art?: BackupArt[] }
  if (!raw || !Array.isArray(raw.songs)) throw new Error('That file does not look like a Flowstate backup.')
  return {
    state: normalizeState(raw),
    art: Array.isArray(raw.art) ? raw.art : [],
  }
}

/* ------------------------------- PNG share -------------------------------- */

const PAPER = {
  light: { bg: '#f8f4ed', ink: '#2c2b33', muted: '#8a8792', line: 'rgba(60,55,50,0.14)', accent: '#1aa88f' },
  dark: { bg: '#17171c', ink: '#f0ece4', muted: '#9b98a4', line: 'rgba(255,255,255,0.13)', accent: '#4bd1b4' },
}

interface PlacedWord {
  text: string
  color: string
  x: number
  width: number
}

interface LoadedCover {
  image: HTMLImageElement
  release: () => void
}

/** The song's artwork, if this device still has the blob behind its id. */
async function loadCover(song: Song): Promise<LoadedCover | null> {
  if (!song.cover) return null
  const blob = await getCoverBlob(song.cover.id).catch(() => null)
  if (!blob) return null
  const url = URL.createObjectURL(blob)
  const image = new Image()
  image.src = url
  try {
    await image.decode()
  } catch {
    URL.revokeObjectURL(url)
    return null
  }
  return { image, release: () => URL.revokeObjectURL(url) }
}

export async function renderSongPng(song: Song, dark = false, square = false): Promise<Blob> {
  await document.fonts.ready
  const W = 1080
  const H = square ? 1080 : 1350
  const pad = 92
  const cover = await loadCover(song)
  // The artwork sits beside the title: a square card has room to tuck it in,
  // the tall card pushes the rule and lyrics down by its extra height.
  const coverSize = square ? 150 : 208
  const coverY = square ? 156 : 168
  const palette = dark ? PAPER.dark : PAPER.light
  const rhymeColors = dark ? RHYME_PALETTE_DARK : RHYME_PALETTE_LIGHT
  const families = collectFamilies(
    song.sections.flatMap((s) => s.lines.map((l) => l.text)),
    'rap',
  )

  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!
  const lettered = ctx as CanvasRenderingContext2D & { letterSpacing?: string }

  const sections = song.sections
    .map((s) => ({
      label: s.title.toUpperCase(),
      lines: s.lines.map((l) => l.text.trim()).filter(Boolean),
    }))
    .filter((s) => s.lines.length)

  const layout = (fontSize: number, titleSize: number) => {
    const lineHeight = Math.round(fontSize * 1.52)
    ctx.font = `400 ${fontSize}px Inter, system-ui, sans-serif`
    const space = ctx.measureText(' ').width
    const placedSections: { label: string; top: number; lines: PlacedWord[][] }[] = []
    let y = 0
    for (const section of sections) {
      y += Math.round(fontSize * 0.9)
      const top = y
      y += Math.round(fontSize * 1.9)
      const lines: PlacedWord[][] = []
      for (const text of section.lines) {
        const words = text.split(/\s+/).filter(Boolean)
        let x = 0
        let row: PlacedWord[] = []
        for (const raw of words) {
          const core = raw.replace(/^[^\w\d']+|[^\w\d']+$/g, '')
          const info = analyzeWord(core)
          const idx = familyColorIndex(info, 'rap', families)
          const color = idx === null ? palette.ink : rhymeColors[idx]
          const width = ctx.measureText(raw).width
          if (x > 0 && x + width > W - pad * 2) {
            lines.push(row)
            row = []
            x = 0
            y += lineHeight
          }
          row.push({ text: raw, color, x, width })
          x += width + space
        }
        lines.push(row)
        y += lineHeight
      }
      placedSections.push({ label: section.label, top, lines })
      y += Math.round(fontSize * 0.7)
    }
    return {
      sections: placedSections,
      total: y,
      lineHeight,
      titleSize,
    }
  }

  // How much lower the title block starts when a cover is beside it.
  const headerExtra = cover ? Math.max(0, coverY + coverSize + 6 - 326) : 0

  let fontSize = 36
  let titleSize = 68
  let result = layout(fontSize, titleSize)
  while (result.total > H - 380 - headerExtra && fontSize > 19) {
    fontSize -= 1.5
    titleSize = Math.max(44, titleSize - 1.2)
    result = layout(fontSize, titleSize)
  }

  ctx.fillStyle = palette.bg
  ctx.fillRect(0, 0, W, H)

  // Paper texture: a couple of barely-there washes.
  const glow = ctx.createRadialGradient(W * 0.18, 0, 40, W * 0.18, 0, H * 0.8)
  glow.addColorStop(0, dark ? 'rgba(255,255,255,0.035)' : 'rgba(255,255,255,0.7)')
  glow.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, W, H)

  // Wordmark
  ctx.save()
  ctx.translate(pad, 82)
  ctx.fillStyle = palette.accent
  ctx.beginPath()
  ctx.moveTo(0, 12)
  ctx.quadraticCurveTo(16, 0, 32, 10)
  ctx.quadraticCurveTo(46, 18, 58, 8)
  ctx.lineTo(58, 20)
  ctx.quadraticCurveTo(44, 30, 30, 22)
  ctx.quadraticCurveTo(16, 14, 0, 26)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = palette.ink
  ctx.font = '600 30px Lora, Georgia, serif'
  ctx.fillText('Flowstate', 74, 28)
  ctx.restore()

  lettered.letterSpacing = '3px'
  ctx.fillStyle = palette.muted
  ctx.font = '500 17px Inter, system-ui, sans-serif'
  ctx.textAlign = 'right'
  ctx.fillText('LYRICS', W - pad, 100)
  ctx.textAlign = 'left'
  lettered.letterSpacing = '0px'

  if (cover) {
    const coverX = W - pad - coverSize
    const square4 = (x: number, y: number, size: number, radius: number) => {
      ctx.beginPath()
      if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, size, size, radius)
      else ctx.rect(x, y, size, size)
    }
    ctx.save()
    square4(coverX, coverY, coverSize, 30)
    ctx.clip()
    const scale = Math.max(coverSize / cover.image.width, coverSize / cover.image.height)
    const drawW = cover.image.width * scale
    const drawH = cover.image.height * scale
    ctx.drawImage(
      cover.image,
      coverX + (coverSize - drawW) / 2,
      coverY + (coverSize - drawH) / 2,
      drawW,
      drawH,
    )
    ctx.restore()
    // Drawn art is in the canvas now, so the blob URL can go.
    cover.release()
    ctx.strokeStyle = palette.line
    ctx.lineWidth = 1
    square4(coverX + 0.5, coverY + 0.5, coverSize - 1, 30)
    ctx.stroke()
  }

  // Title
  ctx.fillStyle = palette.ink
  ctx.font = `600 ${titleSize}px Lora, Georgia, serif`
  const title = song.title.trim() || 'Untitled song'
  const titleWords = title.split(/\s+/)
  const titleLines: string[] = []
  const titleWidth = W - pad * 2 - (cover ? coverSize + 44 : 0)
  let current = ''
  for (const w of titleWords) {
    const next = current ? `${current} ${w}` : w
    if (ctx.measureText(next).width > titleWidth && current) {
      titleLines.push(current)
      current = w
    } else current = next
  }
  titleLines.push(current)
  let titleY = 250
  for (const line of titleLines) {
    ctx.fillText(line, pad, titleY)
    titleY += titleSize * 1.12
  }
  // Keep the rule and lyrics clear of the artwork's lower edge.
  if (cover) titleY = Math.max(titleY, coverY + coverSize + 6)

  lettered.letterSpacing = '2px'
  ctx.fillStyle = palette.muted
  ctx.font = '500 16px Inter, system-ui, sans-serif'
  const meta = [song.artist, song.album, song.genre, tempoTag(song), song.folder]
    .filter(Boolean)
    .join(' · ')
    .toUpperCase()
  ctx.fillText(meta, pad, titleY + 2)
  lettered.letterSpacing = '0px'

  titleY += 40
  ctx.strokeStyle = palette.line
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(pad, titleY)
  ctx.lineTo(W - pad, titleY)
  ctx.stroke()

  const startY = titleY + 88
  const offset = Math.max(0, (startY + result.total > H - 130) ? H - 130 - (startY + result.total) : 0)

  for (const section of result.sections) {
    lettered.letterSpacing = '2.4px'
    ctx.fillStyle = palette.accent
    ctx.font = '600 15px Inter, system-ui, sans-serif'
    ctx.fillText(section.label, pad, startY + section.top + offset)
    lettered.letterSpacing = '0px'
    let y = startY + section.top + offset + Math.round(fontSize * 1.9)
    for (const row of section.lines) {
      for (const word of row) {
        ctx.fillStyle = word.color
        ctx.font = `400 ${fontSize}px Inter, system-ui, sans-serif`
        ctx.fillText(word.text, pad + word.x, y)
      }
      y += result.lineHeight
    }
  }

  ctx.strokeStyle = palette.line
  ctx.beginPath()
  ctx.moveTo(pad, H - 92)
  ctx.lineTo(W - pad, H - 92)
  ctx.stroke()
  ctx.fillStyle = palette.muted
  ctx.font = '400 16px Inter, system-ui, sans-serif'
  ctx.fillText('written in flowstate — free & open source', pad, H - 60)
  ctx.textAlign = 'right'
  ctx.fillText(new Date().toLocaleDateString(undefined, { month: 'short', year: 'numeric' }), W - pad, H - 60)
  ctx.textAlign = 'left'

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not render the image.'))), 'image/png')
  })
}

/**
 * The 1200×630 card a link unfurl shows.
 *
 * A chat client crops a 1080 square to the 1.91:1 an unfurl uses, which removes
 * the title line and the bottom of the lyrics. This draws at the shape the card
 * is actually shown in: the wordmark and title in the top third, the opening
 * lines below, and a fade where the copy runs out so no row is cut through. The
 * square stays the export sheet's format.
 */
export async function renderShareCard(song: Song): Promise<Blob> {
  await document.fonts.ready
  const W = 1200
  const H = 630
  const pad = 72
  const palette = PAPER.light
  const rhymeColors = RHYME_PALETTE_LIGHT
  const families = collectFamilies(
    song.sections.flatMap((s) => s.lines.map((l) => l.text)),
    'rap',
  )

  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!
  const lettered = ctx as CanvasRenderingContext2D & { letterSpacing?: string }

  const cover = await loadCover(song)
  const coverSize = cover ? 126 : 0
  const coverX = W - pad - coverSize
  const coverY = 122

  ctx.fillStyle = palette.bg
  ctx.fillRect(0, 0, W, H)
  const glow = ctx.createRadialGradient(W * 0.14, 0, 40, W * 0.14, 0, H * 1.1)
  glow.addColorStop(0, 'rgba(255,255,255,0.7)')
  glow.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, W, H)

  // The wordmark, at the square card's proportions.
  ctx.save()
  ctx.translate(pad, 46)
  ctx.scale(0.86, 0.86)
  ctx.fillStyle = palette.accent
  ctx.beginPath()
  ctx.moveTo(0, 12)
  ctx.quadraticCurveTo(16, 0, 32, 10)
  ctx.quadraticCurveTo(46, 18, 58, 8)
  ctx.lineTo(58, 20)
  ctx.quadraticCurveTo(44, 30, 30, 22)
  ctx.quadraticCurveTo(16, 14, 0, 26)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = palette.ink
  ctx.font = '600 30px Lora, Georgia, serif'
  ctx.fillText('Flowstate', 74, 28)
  ctx.restore()

  lettered.letterSpacing = '3px'
  ctx.fillStyle = palette.muted
  ctx.font = '500 15px Inter, system-ui, sans-serif'
  ctx.textAlign = 'right'
  ctx.fillText('LYRICS', W - pad, 68)
  ctx.textAlign = 'left'
  lettered.letterSpacing = '0px'

  if (cover) {
    const square4 = (x: number, y: number, size: number, radius: number) => {
      ctx.beginPath()
      if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, size, size, radius)
      else ctx.rect(x, y, size, size)
    }
    ctx.save()
    square4(coverX, coverY, coverSize, 24)
    ctx.clip()
    const scale = Math.max(coverSize / cover.image.width, coverSize / cover.image.height)
    const drawW = cover.image.width * scale
    const drawH = cover.image.height * scale
    ctx.drawImage(
      cover.image,
      coverX + (coverSize - drawW) / 2,
      coverY + (coverSize - drawH) / 2,
      drawW,
      drawH,
    )
    ctx.restore()
    cover.release()
    ctx.strokeStyle = palette.line
    ctx.lineWidth = 1
    square4(coverX + 0.5, coverY + 0.5, coverSize - 1, 24)
    ctx.stroke()
  }

  // A long title steps down to fit three lines instead of pushing the lyrics
  // out of the card.
  const title = song.title.trim() || 'Untitled song'
  const titleWidth = W - pad * 2 - (cover ? coverSize + 40 : 0)
  const wrapTitle = (size: number) => {
    ctx.font = `600 ${size}px Lora, Georgia, serif`
    const lines: string[] = []
    let current = ''
    for (const word of title.split(/\s+/)) {
      const next = current ? `${current} ${word}` : word
      if (ctx.measureText(next).width > titleWidth && current) {
        lines.push(current)
        current = word
      } else current = next
    }
    lines.push(current)
    return lines
  }
  let titleSize = 48
  let titleLines = wrapTitle(titleSize)
  while (titleLines.length > 3 && titleSize > 34) {
    titleSize -= 2
    titleLines = wrapTitle(titleSize)
  }
  if (titleLines.length > 3) {
    titleLines = titleLines.slice(0, 3)
    titleLines[2] = `${titleLines[2]}…`
  }
  ctx.fillStyle = palette.ink
  ctx.font = `600 ${titleSize}px Lora, Georgia, serif`
  let titleY = 172
  for (const line of titleLines) {
    ctx.fillText(line, pad, titleY)
    titleY += titleSize * 1.12
  }

  lettered.letterSpacing = '2px'
  ctx.fillStyle = palette.muted
  ctx.font = '500 14px Inter, system-ui, sans-serif'
  const meta = [song.artist, song.album, song.genre, tempoTag(song), song.folder]
    .filter(Boolean)
    .join(' · ')
    .toUpperCase()
  ctx.fillText(meta, pad, titleY + 4)
  lettered.letterSpacing = '0px'

  const ruleY = titleY + 34
  ctx.strokeStyle = palette.line
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(pad, ruleY)
  ctx.lineTo(W - pad, ruleY)
  ctx.stroke()

  // The opening lines, colored the same way as the square card. When the song
  // runs past the bottom, a fade closes the copy rather than cropping a row.
  const lineSize = 27
  const lineHeight = Math.round(lineSize * 1.5)
  const bodyWidth = W - pad * 2
  const bottom = H - 52
  let y = ruleY + 64
  let truncated = false

  sections: for (const section of song.sections) {
    const lines = section.lines.map((line) => line.text.trim()).filter(Boolean)
    if (!lines.length) continue
    if (y + lineHeight > bottom) {
      truncated = true
      break
    }
    lettered.letterSpacing = '2.4px'
    ctx.fillStyle = palette.accent
    ctx.font = '600 13px Inter, system-ui, sans-serif'
    ctx.fillText(section.title.toUpperCase(), pad, y)
    lettered.letterSpacing = '0px'
    y += Math.round(lineSize * 1.5)
    for (const text of lines) {
      ctx.font = `400 ${lineSize}px Inter, system-ui, sans-serif`
      const space = ctx.measureText(' ').width
      const rows: PlacedWord[][] = []
      let row: PlacedWord[] = []
      let x = 0
      for (const raw of text.split(/\s+/).filter(Boolean)) {
        const core = raw.replace(/^[^\w\d']+|[^\w\d']+$/g, '')
        const idx = familyColorIndex(analyzeWord(core), 'rap', families)
        const color = idx === null ? palette.ink : rhymeColors[idx]
        const width = ctx.measureText(raw).width
        if (x > 0 && x + width > bodyWidth) {
          rows.push(row)
          row = []
          x = 0
        }
        row.push({ text: raw, color, x, width })
        x += width + space
      }
      rows.push(row)
      for (const placed of rows) {
        if (y + lineHeight > bottom) {
          truncated = true
          break sections
        }
        for (const word of placed) {
          ctx.fillStyle = word.color
          ctx.font = `400 ${lineSize}px Inter, system-ui, sans-serif`
          ctx.fillText(word.text, pad + word.x, y)
        }
        y += lineHeight
      }
    }
    y += Math.round(lineSize * 0.7)
  }

  if (truncated) {
    const fade = ctx.createLinearGradient(0, H - 128, 0, H - 40)
    fade.addColorStop(0, `${palette.bg}00`)
    fade.addColorStop(1, palette.bg)
    ctx.fillStyle = fade
    ctx.fillRect(0, H - 128, W, 128)
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Could not render the image.'))),
      'image/png',
    )
  })
}

export async function downloadSongPng(song: Song, dark = false, square = false) {
  const blob = await renderSongPng(song, dark, square)
  downloadBlob(blob, `${safeName(song.title)}${square ? '-square' : ''}.png`)
}

export async function shareSongPng(song: Song, dark = false): Promise<'shared' | 'downloaded'> {
  const blob = await renderSongPng(song, dark, false)
  const file = new File([blob], `${safeName(song.title)}.png`, { type: 'image/png' })
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean }
  // A native sheet only makes sense on a touch device; desktop browsers expose
  // the API too, but some environments have no sheet behind it at all.
  const touch = window.matchMedia?.('(pointer: coarse)').matches
  if (touch && nav.share) {
    try {
      if (!nav.canShare || nav.canShare({ files: [file] })) {
        await nav.share({ files: [file], title: song.title, text: `${song.title} — lyrics` })
        return 'shared'
      }
    } catch {
      // Fall through and hand the image over as a normal download.
    }
  }
  downloadBlob(blob, file.name)
  return 'downloaded'
}

export function printSong(song: Song) {
  const html = printSongHtml(song)

  const bridge = window.flowstate
  if (bridge) {
    void bridge
      .printHtml({ html, title: song.title })
      .then((result) => {
        if (!result.ok) console.error(`[flowstate] print failed: ${result.reason ?? 'unknown'}`)
      })
      .catch((error) => console.error('[flowstate] print failed', error))
    return true
  }

  const printWindow = window.open('', '_blank', 'width=800,height=900')
  if (!printWindow) return false
  printWindow.document.write(html)
  printWindow.document.close()
  printWindow.focus()
  setTimeout(() => printWindow.print(), 250)
  return true
}

/** The printable document, shared by the browser window and the desktop shell. */
export function printSongHtml(song: Song): string {
  const credits = songCreditLine(song)
  const body = song.sections
    .map((section) => {
      const lines = section.lines.map((l) => l.text).filter((l) => l.trim())
      if (!lines.length) return ''
      return `<h2>${escapeHtml(section.title)}</h2><p>${lines.map((l) => escapeHtml(l)).join('<br/>')}</p>`
    })
    .join('')
  return `<!doctype html><html><head><title>${escapeHtml(song.title)}</title>
  <style>
    body{font-family:Georgia,serif;color:#222;max-width:620px;margin:60px auto;line-height:1.65;padding:0 24px}
    h1{font-size:34px;margin-bottom:4px} .meta{color:#777;font-family:system-ui;font-size:12px;letter-spacing:.12em;text-transform:uppercase}
    h2{font-family:system-ui;font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:#1aa88f;margin-top:32px}
    p{font-size:17px;margin-top:8px} footer{margin-top:48px;color:#999;font-family:system-ui;font-size:11px}
  </style></head><body>
  <h1>${escapeHtml(song.title)}</h1>
  ${credits ? `<div class="meta">${escapeHtml(credits)}</div>` : ''}
  <div class="meta">${escapeHtml([song.genre, tempoTag(song), song.folder].join(' · '))}</div>
  ${body}
  <footer>written in Flowstate</footer>
  </body></html>`
}

function escapeHtml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
