<div align="center">

<img src="public/icons/icon-512.png" width="88" height="88" alt="Flowstate" />

# Flowstate

**A calm, local-first songwriting studio — live rhymes, syllables, schemes, beats and takes, on your own device.**

[![CI](https://github.com/shido275/flowstate/actions/workflows/ci.yml/badge.svg)](https://github.com/shido275/flowstate/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/shido275/flowstate?style=flat-square&label=release&color=17a58c)](https://github.com/shido275/flowstate/releases/latest)
[![License](https://img.shields.io/github/license/shido275/flowstate?style=flat-square&label=license&color=5b6aa0)](LICENSE)
[![Platforms](https://img.shields.io/badge/web%20%C2%B7%20android%20%C2%B7%20windows%20%C2%B7%20macos%20%C2%B7%20linux-4d4a55?style=flat-square)](#download)
[![No account needed](https://img.shields.io/badge/account-not%20needed-85818d?style=flat-square)](#privacy)

<img src="docs/screenshots/home.png" width="780" alt="The Flowstate library: a song card, groups for albums and EPs, and a search field" />

<sub>

[Download](#download) · [Run it](#run-it) · [What is inside](#what-is-inside) · [Cloud sync](#cloud-sync-optional) · [Privacy](#privacy) · [Install it](#install-it)

</sub>

</div>

A free, open-source, local-first songwriting studio. Write lyrics with live rhyme colouring, live syllable counts, scansion, a beat grid, section structure, takes, a local beat machine and a booth teleprompter — all on your own device. No account is needed to write; cloud sync is optional, off until you sign in, and only ever copies what you choose to sync.

The calm paper-and-serif interface is modelled on [Flowrite](https://github.com/pi22by7/flowrite); the writing toolset draws on the features writers know from RapPad, RhymeFlux and Lyric Studio.

## Download

Every release carries the same app for each platform. **Start on the web** if you just want to write — it installs as a PWA from the browser and keeps everything on the device.

| | What you get | Build |
| --- | --- | --- |
| **Web** | the whole studio, installable from the browser | [open the demo](https://shido275.github.io/flowstate/) |
| **Android** | a signed APK, Android 7.0 and up | [`Flowstate-<version>.apk`](https://github.com/shido275/flowstate/releases/latest) · [nightly APK](https://github.com/shido275/flowstate/releases/tag/nightly) |
| **Windows** | per-user installer, no admin prompt | [`Flowstate-Setup-<version>.exe`](https://github.com/shido275/flowstate/releases/latest) |
| **macOS** | one universal DMG, Intel and Apple silicon | [`Flowstate-<version>-universal.dmg`](https://github.com/shido275/flowstate/releases/latest) |
| **Linux** | AppImage, `.deb` or `.rpm` | [releases](https://github.com/shido275/flowstate/releases/latest) |

`SHA256SUMS.txt` sits beside every download; the platform notes below say what each build signs with and what a first launch asks of you.

## Run it

```bash
npm install
npm run dev      # http://localhost:3000
npm run build    # typecheck + production build
npm test         # analyzer and export smoke tests
```

## What is inside

<img src="docs/screenshots/editor.png" width="780" align="center" alt="The editor: rhyme colour per word, syllables and scheme letters on the right, and the beat bar along the bottom" />

**Writing canvas**
- Live watercolour rhyme colouring — Strict, Rap or Loose detection, with 15 rhyme families
- Live syllable count, Flowrite-style dot/triangle/hex glyphs, and rhyme-scheme letters (A/B/C)
- Beat grid per line with amber/red drift warnings against the section average
- Undo and redo across lyric and library edits (`⌘/Ctrl+Z`, `⇧⌘/Ctrl+Z`), grouped per typing burst
- Automatic version history — a snapshot every two minutes and when you leave a song, plus manual saves and one-tap restore
- Section types (intro, verse, pre-chorus, hook, bridge, outro), targets and reordering
- Groups for albums, EPs and singles: every song belongs to one, and a group can be renamed or removed without its songs going anywhere (removing one returns them to Drafts)
- Per-bar drafts, voice takes recorded to IndexedDB, and a local “spark” co-writer
- A beat belongs to the song: link it from YouTube, BeatStars, Airbit, SoundCloud or Traktrain, or keep an audio file, under the song’s art and credits. An audio file is copied to a private `beats` bucket with the song (`supabase/migrations/0019_beat_audio.sql` creates it, with the same membership rules as takes), so a beat picked on one device plays on the others; a device that does not have the file downloads it on its next sync pass, so the song is ready to play offline; pressing play fetches it straight away if sync has not caught up yet. The editor shows it above the page, and a linked beat opens where it lives
- Double-click any word for rhymes, same-syllable words, swaps and multi-syllable phrases
- Rhymes come from the built-in dictionary, or from RhymeZone, RhymeBrain, rimas.es (Spanish, Catalan, German, French, Italian and Portuguese), ReimBuch (German), CercaRime (Italian) or any address you point it at — that is how another language gets in (Settings → Rhyme lookup)
- Ghost rhymes on empty bars, focus mode, keyboard-first editing, paste-a-verse support

**Studio tools**
- Rhyme finder grouped by syllable count (perfect / multisyllabic / slant)
- Syllable counter and rhyme-scheme analyser for pasted lyrics
- Flow & scansion view: CMU stress marks, dashed guesses and a beat anchor every four syllables
- Lyric coach: clichés, repeated words, filler, uneven pockets, orphaned rhymes
- “Rate my rap” blueprint with five live scores
- Topic roller, 60-second freestyle pad, and a daily rhyme game
- Song idea generator, full-song reader, structure reordering
- Snippet vault: bookmark a bar in one song, pull it into another
- Synced lyrics: play the beat or the finished song, stamp each bar, and the timeline becomes an `.lrc` — then publish the timed lines to [LRCLIB](https://lrclib.net) from the same panel
- Optional AI assistant: off until you turn it on in Settings and give it an OpenAI-compatible endpoint, model and your own key; requests go straight from the browser to that endpoint
- Export TXT, Markdown, LRC timeline, per-song JSON, 1080×1350 PNG, share sheet, print/PDF, and full JSON backup

**Sound & performance**
- Offline synthesized trap, drill, boom-bap and lo-fi drum patterns with BPM and tap tempo
- Each song’s own beat: a marketplace or streaming link, or an audio file that follows the song to your other devices
- Full-song booth recorder with an optional four-beat count-in and beat playback, alongside per-bar takes
- Booth teleprompter with adjustable size, scroll speed, mirror and screen wake-lock

**Your own words**
- Teach the analyser pronunciations the dictionary does not carry — names, slang, invented words — in Settings. They then count, stress and rhyme like any other word.

## Cloud sync (optional)

A build with `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` shows a **Sign in to sync** pill on the home screen; without them Flowstate is local-only and the SDK is never downloaded.

- One Postgres row per song, keyed by the same id used locally, with a `revision` token so two devices cannot overwrite each other blindly. A device that loses a merge keeps its version in the local history.
- Deletions travel as tombstones. Trash is restorable, *Deleted forever* is a purge that every device learns, and another device can never re-upload a song you erased.
- Settings, folders, the snippet vault and taught pronunciations sync too. Vault and pronunciation removals carry their own tombstones, so removing a snippet on one device actually removes it.
- Invite links share a single song with another writer as an editor or a read-only viewer. A link lasts until it is revoked: **Share** lists the links made for the song, and revoking one stops new people joining. Creating a link needs the right to edit the song; the link's creator or anyone who can edit the song can revoke it, so whoever hands a link out can also cancel it, and the owner can cancel any link on the song. The owner alone removes someone from the song. When `VITE_SONG_PAGE_URL` names the deployed preview host, an invite is handed out as `…/invite/<token>`, which names the song in the paste preview and then sends the reader to `?invite=<token>` where the app redeems it; otherwise the link is that `?invite=<token>` address already and the preview is the site's own. The token stays out of the preview's title, description, address and image — the page knows it only to pass it on — and `public_invite` answers with a title, artist and the invite's role for a live token, nothing more, so the preview never carries lyrics, the slug, the collaborators or anything else. A token the function cannot even ask about — anything that is not a uuid — is read as a dead link rather than an error, so a mistyped address shows the same page as a revoked one while a real failure to reach the database still answers 500. The preview and the landing page say whether the link grants editing or only reading, and fall back to a neutral “join this song” when the role is unrecognized, so a read-only invite never promises writing. `supabase/migrations/0011_invite_preview.sql` creates it.
- **Share page** turns a song into a read-only page at `#/s/<slug>` (the editor's other Publish action delivers timed lyrics to LRCLIB, and is unrelated). Anyone with the link reads the title, structure and lyrics with no account and no session; the slug is 16 characters of a uuid, the page keeps no library on the reader's device, and voice takes, the beat and collaborator emails are never part of it. **Take it down** retires the link, and sharing the page again mints a new one. The page is a copy frozen at the moment you share it: a half-written verse never appears on it, and a link people already hold does not change under them. When the song has changed since, **Share** says so and offers **Update shared copy**, which freezes the new version over the same link; while the copy and the song still match, no update is offered. Sharing a page and taking it down are both allowed to anyone who can edit the song — the same test as changing its lyrics — so an editor cannot share a page that only the owner could retract. Removing a collaborator stays the owner's alone: an editor can create and revoke links, but access already granted is withdrawn only by the owner, and the Share sheet says so beside the member list and the link it creates, not just when a removal is refused. Reading goes through the `public_song` RPC, which is granted to `anon`; `supabase/migrations/0007_public_share.sql` creates it along with the publications table, and `0008_share_roles.sql` applies the editing rule to both sides of these pairs, and `0009_share_cards.sql` creates the public `share` bucket the per-song cards live in, and `0010_public_snapshot.sql` moves the page onto a frozen copy in the publication row and adds the status and update functions the Share sheet uses, and `0013_share_permissions.sql` keeps the page rule one rule on both sides and lets a link's creator revoke it, and `0014_share_card_read.sql` gives the account a read policy on the card bucket so taking a page down can actually delete its card, and `0015_publication_index.sql` lists the live pages the library marks, `0016_revoke_anon.sql` withdraws the anonymous grant Supabase gives every new function, leaving only `public_song` and `public_invite` readable without a session, and `0018_takedown_removes_card.sql` deletes a page's preview card in the same transaction as the page. **Share** hands out `…/<slug>` on the preview host rather than the fragment while `VITE_SONG_PAGE_URL` names that host, because the part of a URL after `#` never reaches a server: the `song-page` Edge Function reads the song through `public_song` and writes Open Graph and Twitter tags naming it and quoting its first lines, and `preview-worker/` hands that page back as `text/html` with the page's own address in `og:url` and the canonical link — Supabase's Edge Runtime answers an HTML body as `text/plain` with a sandboxing CSP, for browsers and crawlers alike, so the function's page can never render or unfurl as served — and then the page sends the browser on to `#/s/<slug>`. That is why a pasted link has a title and a card. The card is the song's own: sharing a page draws it at 1200×630 — the 1.91:1 an unfurl shows, since a 1080 square loses its title and the bottom of its lyrics to the crop — with cover art, credits and the opening lines, and sends it to a public `share` bucket at `<slug>.png`; the function points `og:image` there. A song whose device could not draw one, and a link that has been taken down, fall back to the site-wide `og.png`. Taking a page down removes its card in the same transaction on the server, so a client that dies mid-takedown cannot leave the lyrics image readable at the retired slug; the page and its card are cached for only a minute each, so a takedown is felt promptly. Every song with a live page is marked **Live page** in the library, with **Open** and **Take down** on its card — one `my_publications()` call supplies the whole index. The preview address is opt-in and never inferred from `VITE_SUPABASE_URL` — a cloud project does not mean its functions are deployed, and inferring it handed out a 404 from every build until they were. Without `VITE_SONG_PAGE_URL` (or with a value that is not an http(s) address), links are the plain `#/s/<slug>` and `?invite=<token>` addresses and previews are the site-wide one.
- Cover art follows the song: the image is copied once to a private Storage bucket at `<song id>/<cover id>`, and each device downloads it into IndexedDB. Anyone who can read a shared song sees its artwork; only an owner or editor can replace it. `supabase/migrations/0005_cover_art.sql` creates the bucket and its policies — without it lyrics still sync and art stays on the device that added it.
- A take's audio — a full pass or a single bar — follows its song the same way, at `<song id>/<take id>` in a private `takes` bucket. The file is sent once (a reload does not re-upload it), and a device that does not have it fetches it the first time you press play, then caches it in IndexedDB. The booth shows each take as it is sent, and a send the account refuses — no bucket, over the 60 MB limit, or not allowed for this account — says why and stays parked until you press **Retry now**, rather than being re-sent on every sync pass. `supabase/migrations/0006_take_audio.sql` creates the bucket and its file limit — without it lyrics still sync and take audio stays on the device that recorded it.
- Changes arrive live over Supabase Realtime, with a 45-second incremental poll as the fallback.

Take audio is not part of the JSON backup, which stays small; it travels through Storage only when sync is on, and a take recorded before you signed in is sent on the next sync. A per-bar take recorded on one device plays on another: the line's take list says whether the audio is in the account or only on this device, and fetches it on the first press of play. The badge asks the account for the song's take listing when a list opens — one folder read, no audio — so it stops claiming *In account* after **Erase my cloud copy** and stops saying *This device* about audio the account really holds after site data is cleared.

A free-plan Supabase project pauses after about a week without use; sync shows a connection error until the project is restored from the dashboard.

## Privacy

Everything lives in `localStorage` (lyrics, settings, versions) and IndexedDB (audio takes) in your browser. There is no analytics. Nothing is uploaded unless you sign in, and signing out leaves every song on the device. Settings counts take audio separately from drafts, lists the takes downloaded from your account so they can be cleared and fetched again, and asks the browser to keep local audio from being evicted when space runs low.

With sync on, your songs, settings, folders, snippet vault, taught pronunciations, cover art, beat audio and full-song audio are stored in your Supabase project. **Erase my cloud copy** in the sync sheet removes what the account holds without touching this browser. Shared songs are where your lyrics are readable by other people: an invite link adds one writer as editor or viewer until the owner removes them, and a shared page is readable by anyone holding its link until it is taken down. Sharing a page returns only the title, liner notes, genre/tempo/key, section names and lyric text — never take audio, the beat, device ids or collaborator emails. The preview card drawn when you share the page shows that same title, credits and lyrics, and is deleted along with the page. Passwords are handled by Supabase Auth and never touch Flowstate code.

Export a backup from Settings to move your library without an account. If two tabs have the same library open, the second one stops writing and offers to load the other tab's version instead of silently overwriting it.

## Install it

Flowstate ships a web app manifest and a small service worker. After one online visit, browsers offer **Install** (desktop Chrome) or **Add to Home Screen** (iOS/Android). On install the worker precaches the shell and reads `index.html` for the hashed build files, so the first offline reload has everything it needs; navigations prefer a fast network response and fall back to the cached shell after a beat. Bump `CACHE` in `public/sw.js` when shipping a release that must not come from an older cache.

<details>
<summary><strong>Android app</strong> — the Capacitor shell, signing and the nightly build</summary>

## Android app

`android/` is a [Capacitor](https://capacitorjs.com) shell around the same `dist/` build, so the APK runs the identical local-first app with its lyrics, takes and settings stored on the device.

```bash
npm install
npm run android:apk   # build web assets, sync them, assemble the debug APK
```

The result is `android/app/build/outputs/apk/debug/app-debug.apk`. It needs JDK 21 and Android SDK platform 36 with build-tools 36 (`ANDROID_HOME` and `JAVA_HOME` set), or open `android/` in Android Studio and press Run. The debug APK is self-signed with the debug key and installs on Android 7.0+ (minSdk 24) after allowing installs from unknown sources; publishing to Play needs a release signing config of your own. App id is `com.flowstate.app`, and the launcher icon and splash come from `public/icons/icon-512.png`.

**Signing.** The APK on a release, and the nightly, are `assembleRelease` builds signed with the project's upload key rather than the debug key. That key is kept out of the tree: the workflows unpack it from the repository secrets `ANDROID_KEYSTORE_BASE64` (a base64 PKCS#12), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`. Each job verifies the signature with `apksigner` and fails if the APK is flagged debuggable, so a debug build cannot reach a release by accident. Keep those four secrets backed up: losing the key means every later APK needs a fresh install instead of an upgrade. Because it differs from the debug key, an APK installed from an older debug build has to be uninstalled once. Signing is what removes the development-build signal from Play Protect; a sideloaded app still gets the "install unknown apps" prompt, and Play Protect stops warning altogether only once the app comes from Play.

**Nightly builds.** Every push to `main` runs `.github/workflows/nightly.yml` alongside the Pages deploy, so the prerelease APK follows the website commit by commit. The asset is named after the commit it was built from — `Flowstate-Nightly-<commit>.apk` on the `/releases/tag/nightly` **prerelease** — and the previous APK is deleted only once the new one has uploaded, so the prerelease never sits empty and still holds exactly one build even though the name moves each time. Its `versionName` is `<version>-nightly.<commit>`, which tells it apart from a release build in Android's app info; the `prerelease` flag keeps it out of the repository's "Latest" release, which stays the versioned one.

</details>

<details>
<summary><strong>Windows app</strong> — the Electron shell, the installer and its signing</summary>

## Windows app

`electron/` is a thin shell around the same `dist/` build, served from a private `app://flowstate` origin so the page keeps one stable origin for local storage and counts as a secure context for the microphone.

```bash
npm install
npm run desktop            # build, then open the desktop app
npm run desktop:installer  # build the NSIS installer (run this on Windows)
```

The installer lands in `release/Flowstate-Setup-<version>.exe` and installs per user, so no admin prompt. It is code signed when the repository secrets `WIN_CSC_LINK` (a base64 `.pfx`) and `WIN_CSC_KEY_PASSWORD` are set: electron-builder signs the app and the installer with that certificate, and the workflow fails the build if `Get-AuthenticodeSignature` does not report **Valid**. Without them the build is unchanged and Windows shows "Unknown publisher". A trusted certificate is what stops SmartScreen warning; reputation builds up per certificate, so a brand-new certificate warns on its first downloads. An EV certificate needs a hardware token and so cannot be used here — Azure Trusted Signing (`win.sign` in `electron-builder.yml`) is the CI-friendly alternative.

Every push to `main` runs `.github/workflows/release.yml` as a dry run: the Windows installer and Android APK are built and kept under that run's **Artifacts**, and nothing is published. Pushing a `v*` tag additionally attaches the installers to a GitHub release together with `SHA256SUMS.txt` — the URL and hash a winget manifest needs. Set `FLOWSTATE_DEV_URL=http://localhost:3000` to point the shell at `npm run dev` instead of `dist/`.

Exports, the PNG share image and Print/PDF go through the main process: files open a Save dialog and printing opens the native print dialog. The booth recorder needs Windows **Settings → Privacy → Microphone → Let desktop apps access your microphone**.

</details>

<details>
<summary><strong>macOS app</strong> — the universal DMG and what Gatekeeper asks of it</summary>

## macOS app

The same `electron/` shell builds a universal DMG that runs natively on Intel and Apple Silicon.

```bash
npm install
npm run desktop      # run it from source
npm run desktop:mac  # build release/Flowstate-<version>-universal.dmg (on macOS)
```

There is no Apple Developer ID in this project, so the app is **ad-hoc signed and not notarised**: Gatekeeper blocks the first launch. Try opening it once, then allow it under **System Settings → Privacy & Security → Open Anyway** (macOS 15 and later no longer offer the old right-click → Open shortcut). Alternatively, clear the quarantine flag:

```bash
xattr -dr com.apple.quarantine /Applications/Flowstate.app
```

The booth recorder asks for microphone access on first use; `NSMicrophoneUsageDescription` in `electron-builder.yml` is the string macOS shows in that prompt. Shipping a Gatekeeper-clean build means your own Apple Developer account: replace `identity: '-'` with your certificate, provide it to CI through `CSC_LINK`/`CSC_KEY_PASSWORD`, and enable notarisation (`APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`).

Signing is optional but supported: set `MAC_CSC_LINK` (a base64 `.p12` holding a **Developer ID Application** certificate) and `MAC_CSC_KEY_PASSWORD`, plus `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID`, and the workflow builds with the real certificate and lets electron-builder notarise it — hardened runtime is on for that path, and `build/entitlements.mac.plist` supplies the microphone entitlement it would otherwise deny. With no certificate the DMG is ad-hoc signed, as described above, and the workflow logs a warning instead of failing.

The DMG is built on `macos-latest` for a `v*` tag, a manual run, and every push to `main`. It carries the same renderer build as the website, so a source change has to rebuild it rather than only a change to the shell around it; that does mean a documentation-only push also pays for a 225 MB universal build on a 10x-billed runner. On a release it joins the release with its hash appended to `SHA256SUMS.txt`.

</details>

## Deploy the demo

`vite.config.ts` builds with `base: './'`, so the same `dist/` works at a domain root or under a GitHub Pages project path.

1. Push the repository to GitHub.
2. In **Settings → Pages**, set the source to **GitHub Actions**.
3. `.github/workflows/pages.yml` builds and publishes `dist/` on every push to `main`; `.github/workflows/ci.yml` typechecks, tests and builds on pushes and pull requests; `.github/workflows/release.yml` builds the Windows installer, the Android APK and Play bundle, the macOS DMG, the Linux AppImage, `.deb` and `.rpm`, the Flatpak (gated on `FLATPAK_BUILD`, which is `true`) — and, when `IOS_BUILD` is set, an iOS archive — from every push to `main` as run artifacts, and attaches all of them to a `v*` tag release; `.github/workflows/nightly.yml` refreshes the `nightly` prerelease APK on every push to `main`.

### Linux, the Play bundle and iOS

`npx electron-builder --linux AppImage deb rpm --publish never` produces `release/Flowstate-<version>-x86_64.AppImage` (one file, no install), `release/Flowstate-<version>-amd64.deb` and `release/Flowstate-<version>-x86_64.rpm`. Building the `.rpm` needs `rpmbuild` on the machine (`apt-get install rpm`); the other two do not. None of the three formats has a signing authority to verify against, so the hash in `SHA256SUMS.txt` is what tells a download apart.

A Flatpak is built from `flatpak/com.flowstate.Flowstate.yml` with `flatpak-builder`, from the same packed app the AppImage uses. It runs on the `org.freedesktop.Platform` runtime with `org.electronjs.Electron2.BaseApp`, whose zypak keeps Chromium's sandbox inside the Flatpak sandbox instead of switching it off. The release job that builds it runs on tag releases and on every push to `main`, gated on the repository variable `FLATPAK_BUILD`, which is set to `true`; it attaches `Flowstate-<version>-x86_64.flatpak` to tag releases and keeps the bundle as a run artifact on a branch push. Set that variable to `false` and the Flatpak stops being built — tag and `main` alike — without touching the workflow. A manual dispatch of `release.yml` always builds it whatever the variable says, so the job can be proven without publishing anything. To build the bundle yourself: `npx electron-builder --linux dir --publish never` then, with `flatpak` and `flatpak-builder` installed and the runtime from Flathub, `flatpak-builder --user --force-clean --repo=flatpak-repo flatpak-build flatpak/com.flowstate.Flowstate.yml` followed by `flatpak build-bundle flatpak-repo Flowstate-<version>-x86_64.flatpak com.flowstate.Flowstate`. The Play bundle is `android/app/build/outputs/bundle/release/app-release.aab`, built and signed with the same key as the APK by `./gradlew bundleRelease`; CI verifies its signer with `keytool -printcert -jarfile` before publishing it. The iOS project is committed (`ios/`) and built with `npx cap sync ios`; the release job is off until the repository variable `IOS_BUILD` is `true`, because an installable `.ipa` needs an Apple team. When enabled it archives unsigned, stamped with `package.json`'s version as `MARKETING_VERSION` and the Android `versionCode` fold as `CURRENT_PROJECT_VERSION` (and the job fails if the built `Info.plist` disagrees), and Sideloadly or AltStore re-signs it with your own Apple ID; an App Store submission needs the Developer Program certificate instead.

## Cutting a release

The codephrase for a release is **`giv it`**. When it appears, cut the next version in order and publish it — do not ask which number comes next. The last digit is a decimal place, not semver's unbounded patch: it goes up by one, carries into the minor at ten, and carries into the major after `1.9.9`.

| Current | Next    |
| ------- | ------- |
| `1.0.2` | `1.0.3` |
| `1.0.9` | `1.1.0` |
| `1.9.9` | `2.0.0` |

`npm run version:next` prints what the ladder produces from the current `package.json`; `scripts/next-version.js` is the only implementation of the rule and `scripts/next-version.test.ts` pins the three carry cases. A release is the tag push, and nothing else:

```bash
npm version "$(npm run -s version:next)" --no-git-tag-version   # package.json and the lockfile
git commit -am "Release $(node -p "require('./package.json').version")"
git tag "v$(node -p "require('./package.json').version")"
git push origin main --tags
```

The tag run of `.github/workflows/release.yml` publishes one GitHub release with `Flowstate-Setup-<version>.exe`, `Flowstate-<version>.apk`, `Flowstate-<version>.aab`, `Flowstate-<version>-universal.dmg`, `Flowstate-<version>-x86_64.AppImage`, `Flowstate-<version>-amd64.deb`, `Flowstate-<version>-x86_64.rpm`, `Flowstate-<version>-x86_64.flatpak` (`FLATPAK_BUILD` is `true`) and `SHA256SUMS.txt`. That release is **Latest**; the `/releases/tag/nightly` prerelease stays the rolling APK.
4. For cloud sync, add repository **variables** `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` under **Settings → Secrets and variables → Actions → Variables**. Both are read at build time, so a missing variable deploys a local-only demo — never a broken one. Once the preview host below is deployed, add `VITE_SONG_PAGE_URL` — its origin, for example `https://flowstate-previews.<account>.workers.dev` — as well; without it, share links keep the in-app `#/s/<slug>` address, which always works.
5. In the Supabase dashboard, set **Authentication → URL Configuration → Site URL** to the Pages URL and add it to the redirect allow list. Confirmation and password-reset emails otherwise point at `localhost`.
6. Apply `supabase/migrations/*.sql` in order, or run `supabase link` then `supabase db push`; `supabase/config.toml` holds the local ports and auth settings.
7. Deploy the link preview page, which is public by design because chat clients fetch it without a session:
   ```bash
   supabase functions deploy song-page --no-verify-jwt
   supabase secrets set APP_ORIGIN=https://<user>.github.io/<repo>/
   ```
   Then put a host in front of it that owns the response headers. Supabase's Edge Runtime answers every HTML body as `text/plain` with `content-security-policy: default-src 'none'; sandbox`, for browsers and crawlers alike, so the function's page neither renders nor unfurls as served. `preview-worker/` asks the function for the same page and answers it as `text/html` under its own CSP, re-addressing `og:url` and the canonical link to itself; the function stays the only renderer. Build the bundle and deploy it to any host that serves a Worker — a Freebuff site, or your own Cloudflare account:
   ```bash
   npx esbuild preview-worker/src/index.ts --bundle --format=esm --outfile=preview-worker/dist/index.js
   ```
   It reads two bindings: `SONG_PAGE_ORIGIN` (`https://<ref>.supabase.co/functions/v1/song-page`) and `APP_URL`, where `/` sends a reader — named apart from `APP_ORIGIN`, which hosts reserve for the site's own address. `preview-worker/deploy.json` is the manifest this repository deploys with. Set `VITE_SONG_PAGE_URL` to that Worker's origin, never the function's, and only once `<origin>/<some-slug>` answers `content-type: text/html`.

   The same Worker relays publishing timed lyrics. LRCLIB's CORS allow-list names `content-type` and `X-User-Agent` but not `X-Publish-Token`, so a browser's preflight for `lrclib.net/api/publish` is refused and the request never leaves the page — no client-side trick gets around that, because the header is what CORS is deciding about. `POST <origin>/lrclib/publish` takes the token the tab already solved and the lyrics it wrote, repeats the call to LRCLIB itself and hands the status and body back, so the app still reports LRCLIB's own reason for a refusal. The proof of work stays in the tab, where the cores are. So `VITE_SONG_PAGE_URL` is also what makes **Publish to LRCLIB** work in a browser: without a relay the editor says the build has none rather than reporting a network fault.
   Publish the Worker's **production** environment, not its preview one. A share link is pasted once into someone else's chat and cannot be retargeted afterwards, so it lasts exactly as long as the host at that address: unpublishing the site, deleting it, or deploying something else over it leaves every link already handed out dead, and only the same Worker republished at the same origin repairs them. A preview deployment can be replaced at any time — every push can overwrite it — which is why links people keep do not belong there. The Worker holds no state, so a new deployment that keeps the two bindings and the origin changes nothing for links already in the wild; the links break when the address stops answering, not when the code changes.
   `APP_ORIGIN` is where the function sends a browser for the reader page and where it looks for `og.png`. It is required and has no built-in default: the function runs on the Supabase origin, so it cannot know where the app is served, and a default would send a fork's readers to whoever wrote it. Set it to your Pages URL or custom domain; a deployment without it answers 500 with a configuration message. `public/og.png` is rendered from `og-card.html` at 1200×630 — open that file through the dev server and screenshot it if the card needs changing. The app's own `index.html` preview names no host for the same reason, so a bare app link previews as text rather than pointing at the upstream image.

The site lands at `https://<user>.github.io/<repo>/`.

## Built with

React, TypeScript and Vite. Rhyme and syllable analysis uses the [CMU Pronouncing Dictionary](https://github.com/cmusphinx/cmudict) via `cmu-pronouncing-dictionary`; suggestions are ranked against the [google-10000-english](https://github.com/first20hours/google-10000-english) word list. Type is Lora and Inter (SIL OFL). The co-writer is a deterministic local generator. The optional AI assistant is the one thing that calls a model, and only with the endpoint and key you give it.

The dictionary is a multi-megabyte chunk, so it is loaded after the interface paints: syllable counts fall back to a letter heuristic for the first moment, then rhyme colour and exact counts appear. Tests live next to the analyzers (`src/lib/*.test.ts`) and run under Vitest.

## Not included

Community feeds, battles, full real-time co-writing, a licensed beat library and image search all require a backend or paid services, so they are deliberately absent. The networked features are all optional and all off until you ask for them: cloud sync after signing in, rhyme sites when you pick one, the assistant when you enable it with your own key, and LRCLIB when you press publish. Writing itself is offline.

## License

MIT — see [LICENSE](LICENSE).
