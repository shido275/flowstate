/**
 * The page a public link points at.
 *
 * A published song also lives at `#/s/<slug>` in the app, but a fragment never
 * reaches a server, so a chat client would see the site's own title and no
 * image. This function answers a real path instead:
 * `/functions/v1/song-page/<slug>` (or `/invite/<token>`) reads the whitelisted
 * fields through `public_song` and returns a small HTML document whose Open
 * Graph tags name the song and quote its first lines. The image is the song's
 * own card when the publisher's device drew one (`share/<slug>.png` in a public
 * bucket) and the site-wide `og.png` when it did not. A browser is then handed
 * to the app's reader; a crawler only ever reads the tags.
 *
 * Supabase's Edge Runtime answers an HTML body as `text/plain` with a
 * sandboxing CSP, for browsers and crawlers alike, so this page cannot unfurl as
 * served from here. `preview-worker/` fetches it and answers with headers it
 * owns; this function stays the only renderer, and the Worker only re-addresses
 * the page and sets its content type.
 *
 * `APP_ORIGIN` is required. The function runs on the Supabase origin, so it
 * cannot infer where the app is served, and a built-in default would send a
 * fork's readers — and its fallback image — to whoever wrote the default. Set it
 * once per deployment, trailing slash optional:
 *
 *   supabase functions deploy song-page --no-verify-jwt
 *   supabase secrets set APP_ORIGIN=https://<user>.github.io/<repo>/
 */
import { describeInvite, describeSong, escapeHtml, shareCardUrl } from '../_shared/publicMeta.ts'

const SUPABASE_URL = (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/+$/, '')
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? ''

const HTML = 'text/html; charset=utf-8'
// Short enough that taking a page down is felt almost at once; a takedown also
// deletes the card, and both caches now expire within the minute.
const CACHE = 'public, max-age=60, stale-while-revalidate=120'
const FALLBACK_ALT = 'Flowstate — lyrics worth sharing'

interface PreviewImage {
  url: string
  width: number
  height: number
  alt: string
}

interface InviteSong {
  title?: string | null
  artist?: string | null
  role?: string | null
}

interface PublishedSong {
  title?: string | null
  artist?: string | null
  producer?: string | null
  genre?: string | null
  bpm?: number | null
  key?: string | null
  sections?: { title?: string; lines?: { text?: string }[] }[]
}

/**
 * Where the app is served, normalized to end in `/`. Null when the deployment
 * never set it, which is answered with a configuration error rather than a
 * guessed origin.
 */
function appOrigin(): string | null {
  const configured = (Deno.env.get('APP_ORIGIN') ?? '').trim()
  if (!/^https?:\/\//i.test(configured)) return null
  return configured.replace(/\/*$/, '/')
}

function fallbackImage(app: string): PreviewImage {
  return { url: `${app}og.png`, width: 1200, height: 630, alt: FALLBACK_ALT }
}

function readerUrl(app: string, slug: string): string {
  return `${app}#/s/${encodeURIComponent(slug)}`
}

function serverError(message: string): Response {
  return new Response(message, {
    status: 500,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  })
}

function layout(options: {
  app: string
  title: string
  description: string
  /** The fetched address, or omitted on a page that should not be indexed. */
  canonical?: string | null
  image: PreviewImage
  body: string
  refresh?: string | null
  /** An invite is a door, not an article. */
  type?: 'article' | 'website'
  noindex?: boolean
}): string {
  const { app, title, description, canonical, image, body, refresh, type = 'article' } = options
  const redirect = refresh
    ? `<script>location.replace(${JSON.stringify(refresh).replace(/</g, '\\u003c')})</script>`
    : ''
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}">
${canonical ? `<link rel="canonical" href="${escapeHtml(canonical)}">` : ''}
${options.noindex ? '<meta name="robots" content="noindex">' : ''}
<link rel="icon" href="${escapeHtml(app)}icons/favicon-32.png">
<meta property="og:type" content="${type}">
<meta property="og:site_name" content="Flowstate">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}">
${canonical ? `<meta property="og:url" content="${escapeHtml(canonical)}">` : ''}
<meta property="og:image" content="${escapeHtml(image.url)}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="${image.width}">
<meta property="og:image:height" content="${image.height}">
<meta property="og:image:alt" content="${escapeHtml(image.alt)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escapeHtml(title)}">
<meta name="twitter:description" content="${escapeHtml(description)}">
<meta name="twitter:image" content="${escapeHtml(image.url)}">
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: 32px 20px;
    box-sizing: border-box; background: #faf7f0; color: #2b2a32;
    font: 15px/1.6 'Inter', system-ui, -apple-system, 'Segoe UI', Arial, sans-serif; }
  main { width: min(560px, 100%); }
  .eyebrow { margin: 0 0 10px; font-size: 11px; letter-spacing: .12em; text-transform: uppercase; color: #85818d; }
  h1 { margin: 0 0 12px; font: 400 clamp(30px, 6vw, 42px)/1.08 Georgia, 'Times New Roman', serif; letter-spacing: -.02em; }
  p { margin: 0 0 20px; color: #4d4a55; }
  a { color: #455586; }
  @media (prefers-color-scheme: dark) {
    body { background: #17171d; color: #eeebe3; }
    p { color: #d6d1c8; }
    a { color: #c3ccff; }
  }
</style>
</head>
<body>
<main>
<p class="eyebrow">Shared lyrics</p>
${body}
</main>
${redirect}
</body>
</html>`
}

/**
 * `public_song` and `public_invite` answer a missing row with a null body, so
 * only that means "no such page". A 429 or 503 must not be cached as a 404, so
 * every other failure is thrown and answered with a 500.
 */
async function rpc<T>(name: string, params: Record<string, unknown>): Promise<T | null> {
  if (!SUPABASE_URL || !ANON_KEY) throw new Error('The Supabase connection is not configured.')
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      apikey: ANON_KEY,
      authorization: `Bearer ${ANON_KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(params),
  })
  if (!response.ok) throw new Error(`${name} answered ${response.status}`)
  const body = await response.json()
  return body && typeof body === 'object' ? (body as T) : null
}

function publishedSong(slug: string): Promise<PublishedSong | null> {
  return rpc<PublishedSong>('public_song', { p_slug: slug })
}

/** Title, artist and role for a live invite token; `public_invite` returns nothing else. */
function inviteSong(token: string): Promise<InviteSong | null> {
  return rpc<InviteSong>('public_invite', { p_token: token })
}

/**
 * `public_invite` takes a `uuid`, so a token of any other shape can never name a
 * row: PostgREST rejects it with 400 (22P02) before the query runs. That is a
 * link that is wrong, not an outage, and answering 500 would both hide the
 * dead link and let a mistyped address look transient. Tokens are minted by
 * `gen_random_uuid()`, so this is the exact shape that can match one.
 */
const INVITE_TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function isInviteToken(token: string): boolean {
  return INVITE_TOKEN.test(token)
}

/**
 * The song's own card if the uploader's device managed to draw one. A HEAD is one
 * cheap request against a public object, and the page's own cache is what keeps
 * it from happening on every render; a card nobody can read is no card at all,
 * so anything but a 200 falls back.
 */
async function previewImage(app: string, slug: string, title: string): Promise<PreviewImage> {
  if (!SUPABASE_URL) return fallbackImage(app)
  const url = shareCardUrl(SUPABASE_URL, slug)
  try {
    const head = await fetch(url, { method: 'HEAD' })
    if (head.ok) return { url, width: 1200, height: 630, alt: `${title} — lyrics on Flowstate` }
  } catch {
    // A connection problem is not a missing card, but there is nothing to show.
  }
  return fallbackImage(app)
}

/**
 * The invitation's own preview. Nothing in the tags carries the token: the
 * canonical address is the app itself, the description names the song and stops
 * there, and a link that is dead reads like any other dead page. The redirect is
 * where the token is handed over, and it is not something a crawler quotes.
 */
async function invitePage(app: string, token: string): Promise<Response> {
  // A token that is not a uuid, or not there at all, names nothing; asking the
  // database for it would only earn a parse error. The reader gets the dead-link
  // page, and a real failure to reach the database still answers 500 below.
  if (!isInviteToken(token)) return notFound(app)

  let invite: InviteSong | null
  try {
    invite = await inviteSong(token)
  } catch {
    return serverError('The invitation could not be read just now.')
  }
  if (!invite) return notFound(app)

  const title = (invite.title ?? '').trim() || 'Untitled song'
  const role = (invite.role ?? '').trim()
  const invitation =
    role === 'viewer'
      ? 'You have been invited to read this song.'
      : role === 'editor'
        ? 'You have been invited to write on this song.'
        : 'You have been invited to join this song.'
  const body = `<h1>${escapeHtml(title)}</h1>
<p>${invitation}</p>
<p>Opening your invitation…</p>`

  return new Response(
    layout({
      app,
      title: `${title} — an invitation on Flowstate`,
      description: describeInvite(invite),
      canonical: app,
      image: fallbackImage(app),
      body,
      refresh: `${app}?invite=${encodeURIComponent(token)}`,
      type: 'website',
    }),
    {
      status: 200,
      // A URL that carries a capability does not belong in a shared cache.
      headers: { 'content-type': HTML, 'cache-control': 'no-store' },
    },
  )
}

function notFound(app: string): Response {
  return new Response(
    layout({
      app,
      title: 'This page isn’t available — Flowstate',
      description: 'The link may have been taken down, or it never existed.',
      image: fallbackImage(app),
      noindex: true,
      body: `<h1>This page isn’t available</h1>
<p>The link may have been taken down, or it never existed. Ask the writer for a new one.</p>
<p><a href="${escapeHtml(app)}">Open Flowstate</a></p>`,
    }),
    { status: 404, headers: { 'content-type': HTML, 'cache-control': 'no-store' } },
  )
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value).trim()
  } catch {
    // A malformed escape is just an address that names nothing.
    return ''
  }
}

Deno.serve(async (request) => {
  const app = appOrigin()
  if (!app) return serverError('song-page is not configured: set APP_ORIGIN to the app URL.')

  const url = new URL(request.url)

  const fromInvite = url.pathname.match(/song-page\/invite\/([^/]+)\/?$/)
  if (fromInvite) return invitePage(app, safeDecode(fromInvite[1]))

  const fromPath = url.pathname.match(/song-page\/([^/]+)\/?$/)
  const slug = safeDecode(fromPath?.[1] ?? '')
  if (!slug) return notFound(app)

  let song: PublishedSong | null
  try {
    song = await publishedSong(slug)
  } catch {
    // A network problem should not become a crawlable 404; answer 500 and let
    // the client try again later.
    return serverError('The page could not be read just now.')
  }
  if (!song) return notFound(app)

  const title = (song.title ?? '').trim() || 'Untitled song'
  const description = describeSong(song)
  const image = await previewImage(app, slug, title)
  const body = `<h1>${escapeHtml(title)}</h1>
<p>${escapeHtml(description)}</p>
<p><a href="${escapeHtml(readerUrl(app, slug))}">Open the lyrics in Flowstate</a></p>`

  return new Response(
    layout({
      app,
      title: `${title} — lyrics on Flowstate`,
      description,
      // Without tracking parameters: this is the address a crawler should keep.
      canonical: url.origin + url.pathname,
      image,
      body,
      refresh: readerUrl(app, slug),
    }),
    { status: 200, headers: { 'content-type': HTML, 'cache-control': CACHE } },
  )
})
