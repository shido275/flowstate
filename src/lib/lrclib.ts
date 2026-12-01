import { sha256Hex, sha256Scratch } from './sha256'

/**
 * Publishing timed lyrics to LRCLIB.
 *
 * LRCLIB has no accounts: it hands out a challenge and expects a nonce whose
 * `SHA-256(prefix + nonce)` falls below a target, then takes the lyrics at
 * `/api/publish` with that token (`prefix:nonce`, split by the server before it
 * hashes the two halves back together without the colon). The search runs here,
 * in chunks, so the tab stays usable while it works.
 */
export const LRCLIB_API = 'https://lrclib.net/api'
/** Browsers will not set a User-Agent; LRCLIB reads this header instead. */
export const LRCLIB_CLIENT = 'Flowstate (https://github.com/shido275/flowstate)'

export interface PublishInput {
  trackName: string
  artistName: string
  albumName: string
  /** Track length in seconds. */
  duration: number
  plainLyrics: string
  syncedLyrics: string
}

export interface Challenge {
  prefix: string
  target: string
}

export interface SolveOptions {
  onProgress?: (tries: number) => void
  signal?: AbortSignal
  /** Hashes between yields; the tests shrink it, the app keeps it fast. */
  batch?: number
}

export interface PublishOptions extends SolveOptions {
  fetchImpl?: typeof fetch
}

export function publishProblem(input: PublishInput): string | null {
  if (!input.trackName.trim()) return 'The track needs a title.'
  if (!input.artistName.trim()) return 'The track needs an artist.'
  if (!input.albumName.trim()) return 'LRCLIB asks for an album too — use the single or the project name.'
  if (!Number.isFinite(input.duration) || input.duration < 1 || input.duration > 3600) {
    return 'The length has to be between 1 and 3600 seconds.'
  }
  if (!input.syncedLyrics.trim()) return 'There are no timed lines to publish yet.'
  return null
}

export async function requestChallenge(fetcher: typeof fetch = fetch): Promise<Challenge> {
  let res: Response
  try {
    res = await fetcher(`${LRCLIB_API}/request-challenge`, {
      method: 'POST',
      headers: { 'X-User-Agent': LRCLIB_CLIENT },
    })
  } catch {
    throw new Error('LRCLIB could not be reached from this browser.')
  }
  if (!res.ok) throw new Error(`LRCLIB would not hand out a challenge (${res.status}).`)
  const data = (await res.json()) as Partial<Challenge>
  if (!data.prefix || !data.target) throw new Error('LRCLIB sent a challenge this app cannot read.')
  return { prefix: data.prefix, target: data.target.trim().toLowerCase() }
}

const NONCE_CHARS = 16
const NONCE_DIGITS = 8

const wait = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/**
 * The nonce for a challenge. The message is the prefix followed by 16 hex
 * characters, so its padded block is the same size every try and the buffers are
 * reused; only the last eight characters change.
 */
export async function solveChallenge(
  prefix: string,
  target: string,
  opts: SolveOptions = {},
): Promise<string> {
  const wanted = target.trim().toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(wanted)) throw new Error('LRCLIB sent a challenge this app cannot read.')
  const head = new TextEncoder().encode(prefix)
  const message = new Uint8Array(head.length + NONCE_CHARS)
  message.set(head)
  // The high half of the nonce stays zero; 2^32 tries is far past any target.
  for (let i = 0; i < NONCE_DIGITS; i++) message[head.length + i] = 0x30
  const scratch = sha256Scratch()
  const batch = Math.max(1, opts.batch ?? 20_000)
  const digits = new Array<string>(NONCE_DIGITS)
  let counter = 0
  let tries = 0

  for (;;) {
    for (let i = 0; i < batch; i++) {
      let value = counter++ >>> 0
      for (let d = NONCE_DIGITS - 1; d >= 0; d--) {
        const nibble = value & 15
        message[head.length + NONCE_DIGITS + d] = nibble < 10 ? 48 + nibble : 87 + nibble
        value >>>= 4
      }
      const digest = sha256Hex(message, scratch)
      tries++
      if (digest < wanted) {
        opts.onProgress?.(tries)
        let rest = (counter - 1) >>> 0
        for (let d = NONCE_DIGITS - 1; d >= 0; d--) {
          digits[d] = (rest & 15).toString(16)
          rest >>>= 4
        }
        return `${'0'.repeat(NONCE_DIGITS)}${digits.join('')}`
      }
    }
    opts.onProgress?.(tries)
    await wait()
    if (opts.signal?.aborted) throw new Error('Stopped before the token was ready.')
  }
}

async function problemFrom(res: Response): Promise<string> {
  const body = await res.text()
  try {
    const parsed = JSON.parse(body) as { message?: string; name?: string }
    if (parsed.message) return `LRCLIB said no: ${parsed.message}`
    if (parsed.name) return `LRCLIB said no (${parsed.name}).`
  } catch {
    // Not JSON: fall through to the status.
  }
  return `LRCLIB answered ${res.status}.`
}

/** Publishes the timed lyrics and resolves once LRCLIB has them (201). */
export async function publishLyrics(
  input: PublishInput,
  { fetchImpl, ...opts }: PublishOptions = {},
): Promise<void> {
  const problem = publishProblem(input)
  if (problem) throw new Error(problem)
  const fetcher = fetchImpl ?? fetch
  const challenge = await requestChallenge(fetcher)
  const nonce = await solveChallenge(challenge.prefix, challenge.target, opts)
  let res: Response
  try {
    res = await fetcher(`${LRCLIB_API}/publish`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Publish-Token': `${challenge.prefix}:${nonce}`,
        'X-User-Agent': LRCLIB_CLIENT,
      },
      body: JSON.stringify({
        trackName: input.trackName.trim(),
        artistName: input.artistName.trim(),
        albumName: input.albumName.trim(),
        duration: Math.round(input.duration),
        plainLyrics: input.plainLyrics,
        syncedLyrics: input.syncedLyrics,
      }),
      signal: opts.signal,
    })
  } catch {
    throw new Error('The lyrics could not be sent to LRCLIB.')
  }
  if (!res.ok) throw new Error(await problemFrom(res))
}
