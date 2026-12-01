import type { Song } from '../types'

/**
 * The optional assistant. It is bring-your-own-key: Flowstate ships with no
 * endpoint and no key, and once the writer fills both in, the request goes
 * straight from this browser to that address. Nothing passes through a server
 * of ours, because there is not one.
 */
export interface AssistantConfig {
  endpoint: string
  model: string
  apiKey: string
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

/** Openers under the prompt field, so the assistant is not a blank page. */
export const ASSISTANT_PROMPTS: { label: string; ask: string }[] = [
  { label: 'Finish this verse', ask: 'Write four more bars that finish the last verse and land the rhyme.' },
  { label: 'Punch up the hook', ask: 'Rewrite the hook so it is sharper and easier to sing back, keeping the meaning.' },
  { label: 'Another angle', ask: 'Give me a different angle on this song’s idea, with a fresh image in each bar.' },
  { label: 'Tighten the pockets', ask: 'Rewrite the bars that read long so they sit on the beat, keeping the writer’s words where possible.' },
  { label: 'Title ideas', ask: 'Suggest five titles for this song, each pulled from a line that is already here.' },
]

/**
 * An OpenAI-compatible chat address. The writer may paste the base
 * (`.../v1`) or the full path; both work.
 */
export function chatEndpoint(endpoint: string): string {
  const clean = endpoint.trim().replace(/\/+$/, '')
  if (!clean) return ''
  return /\/chat\/completions$/i.test(clean) ? clean : `${clean}/chat/completions`
}

/** The song as the model should see it: the shape first, then the words. */
export function songSnapshot(song: Song): string {
  const credits = [
    song.artist ? `Artist: ${song.artist}` : '',
    song.artist ? '' : 'Artist: (not set)',
    song.producer ? `Producer: ${song.producer}` : '',
  ].filter(Boolean)
  const sections = song.sections.map((section) => {
    const lines = section.lines.map((line) => (line.text.trim() ? line.text : '')).join('\n')
    return `${section.title}:\n${lines || '(empty)'}`
  })
  return [
    `Title: ${song.title}`,
    `Genre: ${song.genre} · ${song.bpm} BPM · ${song.beatStyle} beat`,
    song.topic ? `Topic: ${song.topic}` : '',
    ...credits,
    '',
    ...sections,
  ]
    .filter((line) => line !== '')
    .join('\n')
}

export function assistantMessages(song: Song, request: string): ChatMessage[] {
  return [
    {
      role: 'system',
      content: [
        'You are the co-writer inside Flowstate, a lyric writing studio.',
        'Answer with lyrics the writer can paste into a bar: no preamble, no explanation,',
        'no section labels unless they are asked for, no markdown fences.',
        'Keep the writer’s voice, language and point of view.',
        'Match the pocket of the bars given: aim for a similar syllable count per line,',
        'and keep the rhyme scheme that is already working.',
      ].join(' '),
    },
    {
      role: 'user',
      content: `${songSnapshot(song)}\n\n---\n\nThe writer asks: ${request.trim()}`,
    },
  ]
}

/** Pulls the reply out of an OpenAI-compatible response. */
export function replyText(payload: unknown): string {
  const data = payload as {
    choices?: { message?: { content?: unknown }; text?: unknown }[]
  }
  const choice = data?.choices?.[0]
  const content = choice?.message?.content ?? choice?.text
  if (typeof content === 'string') return content.trim()
  // Some servers answer with content parts instead of one string.
  if (Array.isArray(content)) {
    return content
      .map((part) => (part && typeof part === 'object' && 'text' in part ? String((part as { text: unknown }).text) : ''))
      .join('')
      .trim()
  }
  return ''
}

async function problemText(res: Response): Promise<string> {
  const body = await res.text()
  let detail = ''
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string }; message?: string }
    detail = parsed.error?.message ?? parsed.message ?? ''
  } catch {
    detail = body.slice(0, 200)
  }
  const suffix = detail ? `: ${detail}` : ''
  return `The assistant answered ${res.status}${suffix}`
}

export async function askAssistant(
  config: AssistantConfig,
  song: Song,
  request: string,
  signal?: AbortSignal,
): Promise<string> {
  const url = chatEndpoint(config.endpoint)
  if (!url) throw new Error('Add an endpoint under Settings → Assistant.')
  if (!config.model.trim()) throw new Error('Name a model under Settings → Assistant.')
  if (!config.apiKey.trim()) throw new Error('Add your API key under Settings → Assistant.')
  if (!request.trim()) throw new Error('Ask for something first.')

  let res: Response
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey.trim()}`,
      },
      body: JSON.stringify({
        model: config.model.trim(),
        messages: assistantMessages(song, request),
        temperature: 0.9,
        stream: false,
      }),
      signal,
    })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    throw new Error(
      'This browser could not reach the endpoint. Check the address, and that the service allows browser requests.',
    )
  }
  if (!res.ok) throw new Error(await problemText(res))
  const body = await res.text()
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    throw new Error('The endpoint answered with something that is not JSON.')
  }
  const reply = replyText(parsed)
  if (!reply) throw new Error('The model sent nothing back.')
  return reply
}
