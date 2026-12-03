// supabase/functions/_shared/publicMeta.ts
function text(value) {
  return typeof value === "string" ? value.trim() : "";
}
function firstLines(song, limit = 2) {
  const sections = Array.isArray(song.sections) ? song.sections : [];
  const found = [];
  for (const section of sections) {
    if (!section || typeof section !== "object") continue;
    const lines = section.lines;
    if (!Array.isArray(lines)) continue;
    for (const line of lines) {
      if (!line || typeof line !== "object") continue;
      const body = text(line.text);
      if (body) found.push(body);
      if (found.length >= limit) return found;
    }
  }
  return found;
}
function clip(value, max) {
  if (value.length <= max) return value;
  const cut = value.slice(0, max - 1);
  return `${cut.replace(/[\s,;:—–-]+$/, "")}\u2026`;
}
function describeSong(song, max = 180) {
  const title = text(song.title) || "Untitled song";
  const artist = text(song.artist);
  const by = artist ? ` by ${artist}` : "";
  const lines = firstLines(song, 2);
  const description = lines.length ? `${lines.join(" / ")} \u2014 lyrics${by} on Flowstate.` : `${title}${by} \u2014 read the lyrics on Flowstate.`;
  return clip(description, max);
}
var SHARE_CARD_BUCKET = "share";
function shareCardPath(slug) {
  return `${slug}.png`;
}
function shareCardUrl(projectUrl, slug) {
  return `${projectUrl.replace(/\/+$/, "")}/storage/v1/object/public/${SHARE_CARD_BUCKET}/${encodeURIComponent(shareCardPath(slug))}`;
}
function describeInvite(invite, max = 180) {
  const title = text(invite.title) || "Untitled song";
  const artist = text(invite.artist);
  const named = artist ? `${title} by ${artist}` : title;
  const role = text(invite.role);
  const invitation = role === "editor" ? "an invitation to write on Flowstate." : role === "viewer" ? "an invitation to read this song on Flowstate." : "an invitation to join this song on Flowstate.";
  return clip(`${named} \u2014 ${invitation}`, max);
}
function escapeHtml(value) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// supabase/functions/song-page/index.ts
var SUPABASE_URL = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/+$/, "");
var ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
var HTML = "text/html; charset=utf-8";
var CACHE = "public, max-age=60, stale-while-revalidate=120";
var FALLBACK_ALT = "Flowstate \u2014 lyrics worth sharing";
function appOrigin() {
  const configured = (Deno.env.get("APP_ORIGIN") ?? "").trim();
  if (!/^https?:\/\//i.test(configured)) return null;
  return configured.replace(/\/*$/, "/");
}
function fallbackImage(app) {
  return { url: `${app}og.png`, width: 1200, height: 630, alt: FALLBACK_ALT };
}
function readerUrl(app, slug) {
  return `${app}#/s/${encodeURIComponent(slug)}`;
}
function serverError(message) {
  return new Response(message, {
    status: 500,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }
  });
}
function layout(options) {
  const { app, title, description, canonical, image, body, refresh, type = "article" } = options;
  const redirect = refresh ? `<script>location.replace(${JSON.stringify(refresh).replace(/</g, "\\u003c")})</script>` : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}">
${canonical ? `<link rel="canonical" href="${escapeHtml(canonical)}">` : ""}
${options.noindex ? '<meta name="robots" content="noindex">' : ""}
<link rel="icon" href="${escapeHtml(app)}icons/favicon-32.png">
<meta property="og:type" content="${type}">
<meta property="og:site_name" content="Flowstate">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}">
${canonical ? `<meta property="og:url" content="${escapeHtml(canonical)}">` : ""}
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
</html>`;
}
async function rpc(name, params) {
  if (!SUPABASE_URL || !ANON_KEY) throw new Error("The Supabase connection is not configured.");
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: ANON_KEY,
      authorization: `Bearer ${ANON_KEY}`,
      "content-type": "application/json"
    },
    body: JSON.stringify(params)
  });
  if (!response.ok) throw new Error(`${name} answered ${response.status}`);
  const body = await response.json();
  return body && typeof body === "object" ? body : null;
}
function publishedSong(slug) {
  return rpc("public_song", { p_slug: slug });
}
function inviteSong(token) {
  return rpc("public_invite", { p_token: token });
}
var INVITE_TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isInviteToken(token) {
  return INVITE_TOKEN.test(token);
}
async function previewImage(app, slug, title) {
  if (!SUPABASE_URL) return fallbackImage(app);
  const url = shareCardUrl(SUPABASE_URL, slug);
  try {
    const head = await fetch(url, { method: "HEAD" });
    if (head.ok) return { url, width: 1200, height: 630, alt: `${title} \u2014 lyrics on Flowstate` };
  } catch {
  }
  return fallbackImage(app);
}
async function invitePage(app, token) {
  if (!isInviteToken(token)) return notFound(app);
  let invite;
  try {
    invite = await inviteSong(token);
  } catch {
    return serverError("The invitation could not be read just now.");
  }
  if (!invite) return notFound(app);
  const title = (invite.title ?? "").trim() || "Untitled song";
  const role = (invite.role ?? "").trim();
  const invitation = role === "viewer" ? "You have been invited to read this song." : role === "editor" ? "You have been invited to write on this song." : "You have been invited to join this song.";
  const body = `<h1>${escapeHtml(title)}</h1>
<p>${invitation}</p>
<p>Opening your invitation\u2026</p>`;
  return new Response(
    layout({
      app,
      title: `${title} \u2014 an invitation on Flowstate`,
      description: describeInvite(invite),
      canonical: app,
      image: fallbackImage(app),
      body,
      refresh: `${app}?invite=${encodeURIComponent(token)}`,
      type: "website"
    }),
    {
      status: 200,
      // A URL that carries a capability does not belong in a shared cache.
      headers: { "content-type": HTML, "cache-control": "no-store" }
    }
  );
}
function notFound(app) {
  return new Response(
    layout({
      app,
      title: "This page isn\u2019t available \u2014 Flowstate",
      description: "The link may have been taken down, or it never existed.",
      image: fallbackImage(app),
      noindex: true,
      body: `<h1>This page isn\u2019t available</h1>
<p>The link may have been taken down, or it never existed. Ask the writer for a new one.</p>
<p><a href="${escapeHtml(app)}">Open Flowstate</a></p>`
    }),
    { status: 404, headers: { "content-type": HTML, "cache-control": "no-store" } }
  );
}
function safeDecode(value) {
  try {
    return decodeURIComponent(value).trim();
  } catch {
    return "";
  }
}
Deno.serve(async (request) => {
  const app = appOrigin();
  if (!app) return serverError("song-page is not configured: set APP_ORIGIN to the app URL.");
  const url = new URL(request.url);
  const fromInvite = url.pathname.match(/song-page\/invite\/([^/]+)\/?$/);
  if (fromInvite) return invitePage(app, safeDecode(fromInvite[1]));
  const fromPath = url.pathname.match(/song-page\/([^/]+)\/?$/);
  const slug = safeDecode(fromPath?.[1] ?? "");
  if (!slug) return notFound(app);
  let song;
  try {
    song = await publishedSong(slug);
  } catch {
    return serverError("The page could not be read just now.");
  }
  if (!song) return notFound(app);
  const title = (song.title ?? "").trim() || "Untitled song";
  const description = describeSong(song);
  const image = await previewImage(app, slug, title);
  const body = `<h1>${escapeHtml(title)}</h1>
<p>${escapeHtml(description)}</p>
<p><a href="${escapeHtml(readerUrl(app, slug))}">Open the lyrics in Flowstate</a></p>`;
  return new Response(
    layout({
      app,
      title: `${title} \u2014 lyrics on Flowstate`,
      description,
      // Without tracking parameters: this is the address a crawler should keep.
      canonical: url.origin + url.pathname,
      image,
      body,
      refresh: readerUrl(app, slug)
    }),
    { status: 200, headers: { "content-type": HTML, "cache-control": CACHE } }
  );
});
