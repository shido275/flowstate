/**
 * The page a public link points at.
 *
 * A published song used to live at `#/s/<slug>`, and a fragment is never sent to
 * a server, so every link carried the site's own title and no image. This
 * function answers a real path instead: `/functions/v1/song-page/<slug>` (or
 * `?s=<slug>`) reads the whitelisted fields through `public_song` and returns a
 * small HTML document whose Open Graph tags name the song and quote its first
 * lines. The image is the song's own card when the publisher's device drew one
 * (`share/<slug>.png` in a public bucket) and the site-wide `og.png` when it did
 * not. A browser is then handed to the app's reader at `#/s/<slug>`; a chat
 * client only ever reads the tags.
 *
 * `song-page/invite/<token>` is the same treatment for an invite link: it names
 * the song the invitation is for, and keeps the token out of every tag a chat
 * client reads. The token travels only in the redirect that opens the app.
 *
 * Deploy it public so crawlers can reach it:
 *
 *   supabase functions deploy song-page --no-verify-jwt
 *   supabase secrets set APP_ORIGIN=https://<user>.github.io/<repo>/
 */
import { describeInvite, describeSong, escapeHtml, shareCardUrl } from '../_shared/publicMeta.ts'

const APP_ORIGIN = (Deno.env.get('APP_ORIGIN') ?? 'https://shido275.github.io/flowstate/').replace(
  /\/?$/,
  '/',
)
const SUPABASE_URL = (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/+$/, '')
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? ''

const HTML = 'text/html; charset=utf-8'
// Short enough that taking a page down is felt, long enough that a busy chat
// does not hit the database for every render.
const CACHE = 'public, max-age=300, stale-while-revalidate=600'

interface PreviewImage {
  url: string
  width: number
  height: number
}

const FALLBACK_IMAGE: PreviewImage = {
  url: `${APP_ORIGIN}og.png`,
  width: 1200,
  height: 630,
}

interface InviteSong {
  title?: string | null
  artist?: string | null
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

function readerUrl(slug: string): string {
  return `${APP_ORIGIN}#/s/${encodeURIComponent(slug)}`
}

function layout(options: {
  title: string
  description: string
  canonical: string
  image: PreviewImage
  imageAlt: string
  body: string
  refresh?: string | null
  /** An invite is a door, not an article. */
  type?: 'article' | 'website'
}): string {
  const { title, description, canonical, image, imageAlt, body, refresh, type = 'article' } =
    options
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
<link rel="canonical" href="${escapeHtml(canonical)}">
<link rel="icon" href="${APP_ORIGIN}icons/favicon-32.png">
<meta property="og:type" content="${type}">
<meta property="og:site_name" content="Flowstate">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:url" content="${escapeHtml(canonical)}">
<meta property="og:image" content="${escapeHtml(image.url)}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="${image.width}">
<meta property="og:image:height" content="${image.height}">
<meta property="og:image:alt" content="${escapeHtml(imageAlt)}">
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

async function publishedSong(slug: string): Promise<PublishedSong | null> {
  if (!SUPABASE_URL || !ANON_KEY) return null
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/public_song`, {
    method: 'POST',
    headers: {
      apikey: ANON_KEY,
      authorization: `Bearer ${ANON_KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ p_slug: slug }),
  })
  if (!response.ok) return null
  const body = await response.json()
  return body && typeof body === 'object' ? (body as PublishedSong) : null
}

/**
 * The song's own card if the uploader's device managed to draw one. A HEAD is one
 * cheap request against a public object, and the page's own cache is what keeps
 * it from happening on every render; a card nobody can read is no card at all,
 * so anything but a 200 falls back.
 */
async function previewImage(slug: string): Promise<PreviewImage> {
  if (!SUPABASE_URL) return FALLBACK_IMAGE
  const url = shareCardUrl(SUPABASE_URL, slug)
  try {
    const head = await fetch(url, { method: 'HEAD' })
    if (head.ok) return { url, width: 1080, height: 1080 }
  } catch {
    // A connection problem is not a missing card, but there is nothing to show.
  }
  return FALLBACK_IMAGE
}

/** Title and artist for a live invite token; `public_invite` returns nothing else. */
async function inviteSong(token: string): Promise<InviteSong | null> {
  if (!SUPABASE_URL || !ANON_KEY) return null
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/public_invite`, {
    method: 'POST',
    headers: {
      apikey: ANON_KEY,
      authorization: `Bearer ${ANON_KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ p_token: token }),
  })
  if (!response.ok) return null
  const body = await response.json()
  return body && typeof body === 'object' ? (body as InviteSong) : null
}

/**
 * The invitation's own preview. Nothing in the tags carries the token: the
 * canonical address is the app itself, the description names the song and stops
 * there, and a link that is dead reads like any other dead page. The redirect is
 * where the token is handed over, and it is not something a crawler quotes.
 */
async function invitePage(token: string): Promise<Response> {
  if (!token) return notFound(APP_ORIGIN)

  let invite: InviteSong | null = null
  try {
    invite = await inviteSong(token)
  } catch {
    return new Response('The invitation could not be read just now.', {
      status: 500,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
    })
  }
  if (!invite) return notFound(APP_ORIGIN)

  const title = (invite.title ?? '').trim() || 'Untitled song'
  const description = describeInvite(invite)
  const body = `<h1>${escapeHtml(title)}</h1>
<p>You have been invited to write on this song.</p>
<p>Opening your invitation…</p>`

  return new Response(
    layout({
      title: `${title} — an invitation on Flowstate`,
      description,
      canonical: APP_ORIGIN,
      image: FALLBACK_IMAGE,
      imageAlt: 'Flowstate — lyrics worth sharing',
      body,
      refresh: `${APP_ORIGIN}?invite=${encodeURIComponent(token)}`,
      type: 'website',
    }),
    {
      status: 200,
      // A URL that carries a capability does not belong in a shared cache.
      headers: { 'content-type': HTML, 'cache-control': 'no-store' },
    },
  )
}

function notFound(canonical: string): Response {
  return new Response(
    layout({
      title: 'This page isn’t available — Flowstate',
      description: 'The link may have been taken down, or it never existed.',
      canonical,
      image: FALLBACK_IMAGE,
      imageAlt: 'Flowstate — lyrics worth sharing',
      body: `<h1>This page isn’t available</h1>
<p>The link may have been taken down, or it never existed. Ask the writer for a new one.</p>
<p><a href="${APP_ORIGIN}">Open Flowstate</a></p>`,
    }),
    { status: 404, headers: { 'content-type': HTML, 'cache-control': 'no-store' } },
  )
}

Deno.serve(async (request) => {
  const url = new URL(request.url)

  const fromInvite = url.pathname.match(/song-page\/invite\/([^/]+)\/?$/)
  if (fromInvite) {
    let token = ''
    try {
      token = decodeURIComponent(fromInvite[1]).trim()
    } catch {
      // A malformed escape is just an address that names no invitation.
      token = ''
    }
    return invitePage(token)
  }

  const fromPath = url.pathname.match(/song-page\/([^/]+)\/?$/)
  const raw = fromPath ? fromPath[1] : (url.searchParams.get('s') ?? '')
  let slug = ''
  try {
    slug = decodeURIComponent(raw).trim()
  } catch {
    // A malformed escape is just an address that names no song.
    slug = ''
  }

  if (!slug) return notFound(url.origin + url.pathname)

  let song: PublishedSong | null = null
  try {
    song = await publishedSong(slug)
  } catch {
    // A network problem should not become a crawlable 404; answer 500 and let
    // the client try again later.
    return new Response('The page could not be read just now.', {
      status: 500,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
    })
  }
  if (!song) return notFound(url.href)

  const title = (song.title ?? '').trim() || 'Untitled song'
  const description = describeSong(song)
  const image = await previewImage(slug)
  const body = `<h1>${escapeHtml(title)}</h1>
<p>${escapeHtml(description)}</p>
<p><a href="${escapeHtml(readerUrl(slug))}">Open the lyrics in Flowstate</a></p>`

  return new Response(
    layout({
      title: `${title} — lyrics on Flowstate`,
      description,
      canonical: url.href,
      image,
      imageAlt: `${title} — lyrics on Flowstate`,
      body,
      refresh: readerUrl(slug),
    }),
    { status: 200, headers: { 'content-type': HTML, 'cache-control': CACHE } },
  )
})
