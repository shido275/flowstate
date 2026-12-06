/**
 * The share preview page, served from a host that owns its response headers.
 *
 * Supabase's Edge Runtime answers an HTML body as `text/plain` with
 * `content-security-policy: default-src 'none'; sandbox`, for every client —
 * browser and crawler alike — so a page taken straight from `song-page` cannot
 * render and its tags are never read. This Worker asks the function for the same
 * page and hands the same bytes back as `text/html`, under a CSP that permits
 * the page's own inline style and redirect, with the page's public address in
 * `rel=canonical` and `og:url` instead of the function's.
 *
 * The function keeps rendering, so the frozen copy, the tags and the dead-link
 * handling still live in one place; the Worker only decides what the function
 * cannot decide for itself. It is a plain Worker module, so any host that serves
 * one can run it — `preview-worker/dist/index.js` is the file to deploy.
 *
 * It also relays publishing timed lyrics to LRCLIB. LRCLIB's CORS allow-list
 * names `content-type` and `X-User-Agent` but not `X-Publish-Token`, so a
 * browser's preflight for its own `/api/publish` is refused and the request
 * never leaves the page — the token can only be sent from a hop that is not
 * subject to CORS. The proof of work still runs in the writer's tab; this host
 * only carries the solved token and the lyrics the rest of the way.
 *
 * Bindings:
 *   SONG_PAGE_ORIGIN  https://<ref>.supabase.co/functions/v1/song-page
 *   APP_URL           the app itself; `/` sends a reader there. Named apart
 *                     because the platform reserves `APP_ORIGIN` for the site's
 *                     own address, which on this host is the Worker itself.
 */

interface Env {
  SONG_PAGE_ORIGIN?: string
  APP_URL?: string
}

const HTML = 'text/html; charset=utf-8'
const PLAIN = 'text/plain; charset=utf-8'
const JSON_TYPE = 'application/json; charset=utf-8'

/** Where the relayed publish goes, and who LRCLIB should see asking. */
const LRCLIB_PUBLISH = 'https://lrclib.net/api/publish'
const LRCLIB_CLIENT = 'Flowstate (https://github.com/shido275/flowstate)'
/** Lyrics are text: a whole song is never anywhere near this. */
const MAX_PUBLISH_BYTES = 256 * 1024
// Enough for the page the function writes and nothing more: its inline style,
// its inline redirect, and the icon it links on the app's origin.
const CSP =
  "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; " +
  "script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"

function base(value: string | undefined): string | null {
  const configured = (value ?? '').trim()
  if (!/^https?:\/\//i.test(configured)) return null
  return configured.replace(/\/+$/, '')
}

function misconfigured(): Response {
  return new Response('The preview page is not configured on this host.', {
    status: 500,
    headers: { 'content-type': PLAIN, 'cache-control': 'no-store' },
  })
}

/**
 * CORS for the relay: any origin may call it, because it forwards a token the
 * caller already solved and lyrics the caller already wrote, and it answers the
 * one method and two headers that call is made of.
 */
function relayHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': 'content-type, x-publish-token',
    'access-control-max-age': '600',
    'cache-control': 'no-store',
    ...extra,
  }
}

function relayProblem(status: number, message: string, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ message }), {
    status,
    headers: relayHeaders({ 'content-type': JSON_TYPE, ...extra }),
  })
}

/**
 * The publish hop the browser cannot make for itself. The body and the status
 * come back exactly as LRCLIB answered them, so the app reports the reason
 * LRCLIB gave rather than a generic failure.
 */
async function relayPublish(request: Request): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: relayHeaders() })
  }
  if (request.method !== 'POST') {
    return relayProblem(405, 'Only POST publishes lyrics.', { allow: 'POST, OPTIONS' })
  }
  const token = request.headers.get('x-publish-token')?.trim()
  if (!token) return relayProblem(400, 'LRCLIB needs a publish token beside the lyrics.')

  const body = await request.text()
  if (!body.trim()) return relayProblem(400, 'There are no lyrics in that request.')
  if (body.length > MAX_PUBLISH_BYTES) return relayProblem(413, 'That is too much text to publish.')

  let upstream: Response
  try {
    upstream = await fetch(LRCLIB_PUBLISH, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-publish-token': token,
        'x-user-agent': LRCLIB_CLIENT,
      },
      body,
    })
  } catch {
    return relayProblem(502, 'LRCLIB could not be reached just now.')
  }

  const answer = await upstream.text()
  return new Response(answer, {
    status: upstream.status,
    headers: relayHeaders({
      'content-type': upstream.headers.get('content-type') ?? JSON_TYPE,
    }),
  })
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)

    // The one path that is not a page: publishing timed lyrics, which the
    // browser cannot do itself because of LRCLIB's CORS allow-list.
    if (url.pathname === '/lrclib/publish') return relayPublish(request)

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed', {
        status: 405,
        headers: { allow: 'GET, HEAD', 'content-type': PLAIN, 'cache-control': 'no-store' },
      })
    }

    if (url.pathname === '/' || url.pathname === '') {
      const app = base(env.APP_URL)
      if (!app) return misconfigured()
      return new Response(null, {
        status: 302,
        headers: { location: app, 'cache-control': 'no-store' },
      })
    }

    const upstream = base(env.SONG_PAGE_ORIGIN)
    if (!upstream) return misconfigured()

    // The function's own address for this page is also the `canonical` and
    // `og:url` it writes, so the page can be re-addressed by replacing exactly
    // that string.
    const upstreamUrl = `${upstream}${url.pathname}`
    let page: Response
    try {
      page = await fetch(upstreamUrl, {
        method: request.method,
        headers: { accept: 'text/html,application/xhtml+xml' },
        redirect: 'manual',
      })
    } catch {
      return new Response('The page could not be read just now.', {
        status: 502,
        headers: { 'content-type': PLAIN, 'cache-control': 'no-store' },
      })
    }

    const body = await page.text()
    const isHtml = /^\s*<!doctype html/i.test(body)
    // A HEAD has no body to inspect; the function's only non-HTML answer is its
    // own 500, so anything else is the page.
    const asPage = isHtml || (request.method === 'HEAD' && page.status !== 500)

    if (!asPage) {
      // One of the function's plain-text failures. It is not a page, and a
      // transient one must not be cached.
      return new Response(request.method === 'HEAD' ? null : body, {
        status: page.status,
        headers: { 'content-type': PLAIN, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
      })
    }

    const address = `${url.origin}${url.pathname}`
    const html = isHtml ? body.split(upstreamUrl).join(address) : ''
    return new Response(request.method === 'HEAD' ? null : html, {
      status: page.status,
      headers: {
        'content-type': HTML,
        // The function already decided how long this may be kept: a live page
        // for a minute, an invitation or a dead link not at all.
        'cache-control': page.headers.get('cache-control') ?? 'no-store',
        'content-security-policy': CSP,
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
      },
    })
  },
}
