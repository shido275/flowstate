import { searchNonce, targetWords } from './lrclibPow'

/**
 * Publishing timed lyrics to LRCLIB.
 *
 * LRCLIB has no accounts: it hands out a challenge and expects a nonce whose
 * `SHA-256(prefix + nonce)` falls below a target, then takes the lyrics at
 * `/api/publish` with that token (`prefix:nonce`, the server splitting the token
 * and hashing the halves back together). The search runs in one worker per core,
 * so it finishes in seconds while the tab stays usable.
 *
 * The publish itself cannot be a browser request: LRCLIB's CORS allow-list names
 * `content-type` and `X-User-Agent` but not `X-Publish-Token`, so the preflight
 * for `/api/publish` is refused and the call never leaves the page. The app's
 * own host — the same Worker that serves share previews — takes the solved token
 * and the lyrics and repeats the call without a browser in the way
 * (`preview-worker/src/index.ts`), which is what `publishEndpoint` finds through
 * `VITE_SONG_PAGE_URL`.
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
  /** Searchers to start. Two or more uses workers; one runs on this thread. */
  workers?: number
}

export interface PublishOptions extends SolveOptions {
  fetchImpl?: typeof fetch
  /** Override the relay base; the tests use one, the app reads the env. */
  relayUrl?: string | null
}

/**
 * Where the publish call goes: the relay on the app's own host when the build was
 * told one, and LRCLIB directly otherwise. Direct works only where CORS does not
 * apply (the tests, a Node client); every browser refuses it, which is why a
 * build with no `VITE_SONG_PAGE_URL` says so instead of looking like a network
 * fault.
 */
export function publishEndpoint(relayUrl?: string | null): string {
  const configured = (
    relayUrl ?? (import.meta.env?.VITE_SONG_PAGE_URL as string | undefined)
  )?.trim()
  if (configured && /^https?:\/\//i.test(configured)) {
    return `${configured.replace(/\/+$/, '')}/lrclib/publish`
  }
  return `${LRCLIB_API}/publish`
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

/** Hashes per worker between reports; big enough that the messages do not matter. */
const WORKER_BATCH = 200_000
const MAX_SEARCHERS = 8

/**
 * How many searchers to start. A live challenge is millions of hashes, so this
 * is the difference between seconds and minutes; a page with one usable core, or
 * a test environment, runs the search inline instead.
 */
function searcherCount(): number {
  if (typeof Worker === 'undefined') return 1
  // Test environments expose a Worker that never answers a module URL.
  if (import.meta.env?.MODE === 'test') return 1
  const cores = globalThis.navigator?.hardwareConcurrency ?? 4
  return Math.max(1, Math.min(MAX_SEARCHERS, cores - 1))
}

/** A worker could not be started at all, so the search has to run inline. */
class NoWorkersError extends Error {}

interface WorkerReply {
  type: 'progress' | 'found' | 'error'
  tries?: number
  nonce?: string
  message?: string
}

function searchInWorkers(
  prefix: string,
  target: string,
  count: number,
  opts: SolveOptions,
): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const workers: Worker[] = []
    const tried = new Array<number>(count).fill(0)
    let settled = false

    const finish = (run: () => void) => {
      if (settled) return
      settled = true
      for (const worker of workers) worker.terminate()
      opts.signal?.removeEventListener('abort', onAbort)
      run()
    }
    const onAbort = () => finish(() => reject(new Error('Stopped before the token was ready.')))
    opts.signal?.addEventListener('abort', onAbort)

    for (let index = 0; index < count; index++) {
      let worker: Worker
      try {
        worker = new Worker(new URL('./lrclibPowWorker.ts', import.meta.url), { type: 'module' })
      } catch {
        finish(() => reject(new NoWorkersError('Workers are not available here.')))
        return
      }
      worker.onmessage = (event: MessageEvent<WorkerReply>) => {
        const reply = event.data
        if (reply.type === 'progress') {
          tried[index] = reply.tries ?? 0
          opts.onProgress?.(tried.reduce((sum, value) => sum + value, 0))
          return
        }
        if (reply.type === 'found' && reply.nonce) {
          finish(() => resolve(reply.nonce as string))
          return
        }
        finish(() => reject(new Error(reply.message ?? 'The token search failed.')))
      }
      worker.onerror = () => finish(() => reject(new Error('The token search failed.')))
      worker.postMessage({ prefix, target, index, stride: count, batch: WORKER_BATCH })
      workers.push(worker)
    }

    if (opts.signal?.aborted) onAbort()
  })
}

/**
 * The nonce for a challenge: a counter whose `SHA-256(prefix + nonce)` falls
 * below the target. One worker per spare core shares the counter space, so the
 * page keeps its thread and the search finishes in seconds rather than minutes.
 */
export async function solveChallenge(
  prefix: string,
  target: string,
  opts: SolveOptions = {},
): Promise<string> {
  const wanted = target.trim().toLowerCase()
  const words = targetWords(wanted)
  if (!words) throw new Error('LRCLIB sent a challenge this app cannot read.')

  const count = Math.max(1, Math.floor(opts.workers ?? searcherCount()))
  if (count < 2) {
    const found = await searchNonce(prefix, words, {
      batch: opts.batch,
      signal: opts.signal,
      onProgress: opts.onProgress,
    })
    if (!found) throw new Error('The token search did not finish.')
    return found.nonce
  }

  // No workers here — a page without module workers, or the Electron build on
  // `file://` — so the same search runs on this thread instead.
  try {
    return await searchInWorkers(prefix, wanted, count, opts)
  } catch (error) {
    if (!(error instanceof NoWorkersError)) throw error
  }
  const found = await searchNonce(prefix, words, {
    batch: opts.batch,
    signal: opts.signal,
    onProgress: opts.onProgress,
  })
  if (!found) throw new Error('The token search did not finish.')
  return found.nonce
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
  const endpoint = publishEndpoint(opts.relayUrl)
  const relayed = endpoint !== `${LRCLIB_API}/publish`
  const challenge = await requestChallenge(fetcher)
  const nonce = await solveChallenge(challenge.prefix, challenge.target, opts)
  let res: Response
  try {
    res = await fetcher(endpoint, {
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
    throw new Error(
      relayed
        ? 'The lyrics could not be sent to LRCLIB — the relay did not answer.'
        : 'LRCLIB refuses the publish token from a browser, and this build has no relay: set VITE_SONG_PAGE_URL.',
    )
  }
  // A host without the relay answers its own 404, which LRCLIB never would.
  if (res.status === 404 && relayed) {
    throw new Error('The LRCLIB relay is not deployed on this build\u2019s host.')
  }
  if (!res.ok) throw new Error(await problemFrom(res))
}
