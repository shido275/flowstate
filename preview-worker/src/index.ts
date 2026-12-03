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

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)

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
