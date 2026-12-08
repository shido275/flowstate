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

/** Pauses between a rate-limited call and its single retry; the tests pass a no-op. */
export type RetryWait = (ms: number, signal?: AbortSignal) => Promise<void>

export interface PublishOptions extends SolveOptions {
  fetchImpl?: typeof fetch
  /** Override the relay base; the tests use one, the app reads the env. */
  relayUrl?: string | null
  /** Stands in for the real pause in tests, so a Retry-After does not sleep. */
  retryWait?: RetryWait
}

/**
 * Which hop a publish stopped on. A writer on a phone cannot read a stack trace,
 * so the panel names the step: the challenge, the token search, the relay, or
 * LRCLIB itself. Those are the only places the call can die.
 */
export type PublishStage = 'fields' | 'challenge' | 'token' | 'relay' | 'lrclib' | 'unknown'

export interface PublishFailure {
  stage: PublishStage
  /** What went wrong, with the status and LRCLIB's own words when it gave some. */
  problem: string
  /** The one thing the writer can do about it. */
  hint: string
  /** The HTTP status, when a host answered. */
  status?: number
}

/** A publish failure that carries the step it stopped on. */
export class PublishError extends Error implements PublishFailure {
  readonly stage: PublishStage
  readonly problem: string
  readonly hint: string
  readonly status?: number

  constructor(stage: PublishStage, problem: string, hint: string, status?: number) {
    super(problem)
    this.name = 'PublishError'
    this.stage = stage
    this.problem = problem
    this.hint = hint
    this.status = status
  }
}

/** The heading the panel prints above the reason, numbered as the flow runs. */
export function publishStageTitle(stage: PublishStage): string {
  switch (stage) {
    case 'fields':
      return 'Before sending — the song details'
    case 'challenge':
      return 'Stopped at step 1 of 3 — LRCLIB’s challenge'
    case 'token':
      return 'Stopped at step 2 of 3 — the token search'
    case 'relay':
      return 'Stopped at step 3 of 3 — the relay'
    case 'lrclib':
      return 'Stopped at step 3 of 3 — LRCLIB'
    default:
      return 'Publish stopped'
  }
}

/** Anything thrown by `publishLyrics`, in the shape the panel prints. */
export function publishFailure(error: unknown): PublishFailure {
  if (error instanceof PublishError) return error
  const problem = error instanceof Error ? error.message : String(error ?? '')
  return { stage: 'unknown', problem: problem || 'The lyrics did not reach LRCLIB.', hint: '' }
}

function hostOf(endpoint: string): string {
  try {
    return new URL(endpoint).host
  } catch {
    return endpoint
  }
}

/** A Retry-After longer than this is honoured up to here, then retried anyway. */
const MAX_RETRY_WAIT_MS = 60_000
/** Nothing useful to go on: a short beat rather than hammering LRCLIB at once. */
const DEFAULT_RETRY_WAIT_MS = 5_000

/**
 * How long LRCLIB asked us to wait: `Retry-After` is either a number of seconds
 * or an HTTP date. A wild value is capped so a phone is never parked for an
 * hour, and a missing or unreadable one falls back to a short pause.
 */
export function retryAfterMs(res: Response, now = Date.now()): number {
  const header = res.headers.get('Retry-After')?.trim()
  if (header) {
    const seconds = Number(header)
    if (Number.isFinite(seconds)) return Math.min(MAX_RETRY_WAIT_MS, Math.max(0, seconds * 1000))
    const at = Date.parse(header)
    if (Number.isFinite(at)) return Math.min(MAX_RETRY_WAIT_MS, Math.max(0, at - now))
  }
  return DEFAULT_RETRY_WAIT_MS
}

const pause: RetryWait = (ms, signal) => {
  if (ms <= 0) return Promise.resolve()
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(new Error('Stopped while waiting out LRCLIB’s rate limit.'))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    if (signal?.aborted) onAbort()
    else signal?.addEventListener('abort', onAbort, { once: true })
  })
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

export async function requestChallenge(
  fetcher: typeof fetch = fetch,
  { signal, retryWait }: { signal?: AbortSignal; retryWait?: RetryWait } = {},
): Promise<Challenge> {
  const ask = () =>
    fetcher(`${LRCLIB_API}/request-challenge`, {
      method: 'POST',
      headers: { 'X-User-Agent': LRCLIB_CLIENT },
      signal,
    })
  let res: Response
  try {
    res = await ask()
    // Same treatment as a rate-limited publish: wait what LRCLIB asks, ask once more.
    if (res.status === 429) {
      await (retryWait ?? pause)(retryAfterMs(res), signal)
      res = await ask()
    }
  } catch {
    if (signal?.aborted) {
      throw new PublishError(
        'challenge',
        'Stopped before LRCLIB handed out a challenge.',
        'Nothing was sent. Publish again when you are ready.',
      )
    }
    throw new PublishError(
      'challenge',
      'LRCLIB never answered the challenge request — step 1 did not leave the phone.',
      'Nothing was sent. Check the connection and publish again; if it keeps happening, LRCLIB is unreachable from this network.',
    )
  }
  if (!res.ok) {
    throw new PublishError(
      'challenge',
      `LRCLIB would not hand out a challenge (${res.status}).`,
      res.status === 429
        ? 'LRCLIB rate limited the challenge request even after the wait it asked for. Give it a few minutes, then publish again.'
        : res.status >= 500
          ? 'The fault is on LRCLIB’s side. Nothing was sent; try again in a minute.'
          : 'LRCLIB refused the challenge request, so no lyrics were sent. Try again shortly.',
      res.status,
    )
  }
  const data = (await res.json().catch(() => ({}))) as Partial<Challenge>
  if (!data.prefix || !data.target) {
    throw new PublishError(
      'challenge',
      'LRCLIB answered with a challenge this app cannot read.',
      'This build is out of date with LRCLIB’s challenge format and needs an app update.',
    )
  }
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

/**
 * A refusal, named by the hop that gave it. LRCLIB answers with
 * `{message, name}`; the relay answers with `{message}` alone, so on a relayed
 * call a body without a name is the relay talking and not LRCLIB.
 */
async function publishRefusal(
  res: Response,
  relayed: boolean,
  endpoint: string,
  /** How long the publish paused for a first 429 before sending again. */
  waitedMs = 0,
): Promise<PublishError> {
  const body = await res.text()
  let answer: { message?: string; name?: string } = {}
  try {
    const parsed = JSON.parse(body) as unknown
    if (parsed && typeof parsed === 'object') answer = parsed as { message?: string; name?: string }
  } catch {
    // Not JSON: the status is all there is to report.
  }
  const said = answer.message ? ` — “${answer.message}”` : ''
  const status = res.status

  // A host without the relay answers its own 404, which LRCLIB never would.
  if (status === 404 && relayed) {
    return new PublishError(
      'relay',
      `The LRCLIB relay is not deployed on this build’s host (404 at ${endpoint}).`,
      'That host has no /lrclib/publish route, so the token never left the phone. VITE_SONG_PAGE_URL has to point at the Worker that serves the relay.',
      status,
    )
  }
  if (status === 502 && relayed) {
    return new PublishError(
      'relay',
      `The relay could not pass the publish to LRCLIB (502)${said}.`,
      'The token and lyrics did reach the relay, so the app side is fine — either the relay could not reach LRCLIB or the relay itself is down. Publish again in a minute.',
      status,
    )
  }
  if (status === 413 && relayed) {
    return new PublishError(
      'relay',
      `The relay refused the lyrics as too large (413)${said}.`,
      'Only a song far longer than normal gets here — trim the lyrics and publish again.',
      status,
    )
  }
  if (answer.name === 'IncorrectPublishTokenError') {
    return new PublishError(
      'lrclib',
      `LRCLIB rejected the publish token (${status} IncorrectPublishTokenError)${said}.`,
      'The proof of work was solved but LRCLIB would not take the token: a challenge expires after five minutes and a token works once. Publish again for a fresh one.',
      status,
    )
  }
  if (status === 429) {
    const paused = waitedMs > 0 ? `${Math.max(1, Math.round(waitedMs / 1000))}s` : 'the wait'
    return new PublishError(
      'lrclib',
      `LRCLIB is still rate limiting this connection (429)${said}.`,
      `The publish already paused ${paused} for the Retry-After and sent the token once more; LRCLIB limited that retry too, so nothing was written. Give it a few minutes, then publish again.`,
      status,
    )
  }
  if (status >= 500) {
    return new PublishError(
      'lrclib',
      `LRCLIB is failing on its side (${status})${said}.`,
      'The lyrics reached LRCLIB and it answered with a server error — retry in a minute. Nothing in this build needs changing.',
      status,
    )
  }
  if (relayed && status === 400 && !answer.name) {
    return new PublishError(
      'relay',
      `The relay refused the request (400)${said}.`,
      'The relay never forwarded this one to LRCLIB — the request it received had no token or no lyrics in it.',
      status,
    )
  }
  if (status >= 400) {
    return new PublishError(
      'lrclib',
      `LRCLIB refused the lyrics (${status}${answer.name ? ` ${answer.name}` : ''})${said}.`,
      'LRCLIB rejected something in the record — its message above is the reason. Fix that and publish again.',
      status,
    )
  }
  return new PublishError(
    'unknown',
    `The publish did not succeed (${status})${said}.`,
    'Publish again; if it keeps happening, the status above is what to report.',
    status,
  )
}

/** Publishes the timed lyrics and resolves once LRCLIB has them (201). */
export async function publishLyrics(
  input: PublishInput,
  { fetchImpl, ...opts }: PublishOptions = {},
): Promise<void> {
  const problem = publishProblem(input)
  if (problem) {
    throw new PublishError(
      'fields',
      problem,
      'Everything else is still here — fix that field and press Publish again.',
    )
  }
  const fetcher = fetchImpl ?? fetch
  const endpoint = publishEndpoint(opts.relayUrl)
  const relayed = endpoint !== `${LRCLIB_API}/publish`
  const challenge = await requestChallenge(fetcher, {
    signal: opts.signal,
    retryWait: opts.retryWait,
  })
  let nonce: string
  try {
    nonce = await solveChallenge(challenge.prefix, challenge.target, opts)
  } catch (error) {
    throw new PublishError(
      'token',
      error instanceof Error ? error.message : 'The token search failed.',
      'Nothing was sent to LRCLIB. Press Publish again to ask for a fresh challenge.',
    )
  }
  const token = `${challenge.prefix}:${nonce}`
  const send = () =>
    fetcher(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Publish-Token': token,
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
  // A rate limit is a wait, not a dead end: LRCLIB says how long, the same
  // token goes again once, and only a second 429 is reported as the stop it is.
  let res: Response
  let waited = 0
  try {
    res = await send()
    if (res.status === 429) {
      waited = retryAfterMs(res)
      await (opts.retryWait ?? pause)(waited, opts.signal)
      res = await send()
    }
  } catch {
    if (opts.signal?.aborted) {
      throw new PublishError(
        relayed ? 'relay' : 'lrclib',
        waited ? 'Stopped while waiting out LRCLIB’s rate limit.' : 'Stopped before LRCLIB answered.',
        waited
          ? 'A rate-limited publish writes nothing, so publishing again once the wait is over is safe.'
          : 'Whether it was published is not known; open the song on LRCLIB before publishing again.',
      )
    }
    throw new PublishError(
      'relay',
      relayed
        ? `The relay at ${hostOf(endpoint)} did not answer — the token never left the phone.`
        : 'This build has no publish relay (VITE_SONG_PAGE_URL is empty), so the token cannot leave the browser.',
      relayed
        ? 'That host is unreachable or refused the request. Check the network, then publish again.'
        : 'LRCLIB’s CORS policy blocks X-Publish-Token, so a direct browser publish can never work: this build needs VITE_SONG_PAGE_URL pointing at the relay.',
    )
  }
  if (!res.ok) throw await publishRefusal(res, relayed, endpoint, waited)
}
