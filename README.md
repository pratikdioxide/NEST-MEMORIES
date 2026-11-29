# Nest

A warm, paper-textured photo journal built with Next.js (App Router) for two people: **Pratik (admin)** and **Ashish**. Login only, no sign-up.

- **Neon (Postgres)** stores events, days, photo records, comments, circles, profiles and changed passwords.
- **Telegram over MTProto (no bot)** stores the actual photos and videos in one private channel. The server streams them back with HTTP Range support, so videos play and seek in the browser.
- **Render** hosts it as one Node web service. There is no demo data: a fresh install is empty.

## Run locally

```bash
cp .env.local.example .env.local   # fill it in (see below)
npm install
npm run dev                        # http://localhost:3000
```

## Set it up (once)

**1. Neon.** Create a project at neon.tech, copy the connection string into `DATABASE_URL`. The tables are created automatically the first time the app talks to the database.

**2. Telegram (MTProto).**
1. Go to https://my.telegram.org > *API development tools*, create an app, and note the **API ID** and **API hash**.
2. In Telegram, create a **private channel** (this is your storage). Get its id (it looks like `-1001234567890`, e.g. forward a message from it to a "get id" bot) and put it in `TELEGRAM_CHAT_ID`. The account you log in with must be the owner/admin of the channel.
3. On your computer run `TELEGRAM_API_ID=... TELEGRAM_API_HASH=... npm run session`, log in with your phone number, and copy the printed string into `TELEGRAM_SESSION`. Treat it like a password.

**3. Login.** `AUTH_SECRET` (32+ random characters), `PRATIK_PASSWORD`, `ASHISH_PASSWORD`. A password changed in Settings is stored in Neon (salted PBKDF2) and wins over the variable.

| Variable | What it is |
| --- | --- |
| `AUTH_SECRET` | signs the login cookie (`openssl rand -hex 32`) |
| `PRATIK_PASSWORD`, `ASHISH_PASSWORD` | starting passwords |
| `DATABASE_URL` | Neon connection string |
| `TELEGRAM_API_ID`, `TELEGRAM_API_HASH` | from my.telegram.org |
| `TELEGRAM_SESSION` | from `npm run session` |
| `TELEGRAM_CHAT_ID` | the private channel id |
| `RENDER_EXTERNAL_URL` | set by Render itself; used for the self-ping |

## Deploy on Render

1. Push this folder to GitHub.
2. Render > **New + > Blueprint** (uses `render.yaml`) or **New + > Web Service** with build command `npm install && npm run build` and start command `npm start`. Node 20.
3. Fill in the environment variables above and deploy.
4. Open the site, sign in, and upload something. Check the Render logs for `[telegram] connected`.

### Keep it awake with UptimeRobot

Render's free plan sleeps after 15 minutes without traffic. Add a monitor at uptimerobot.com:

- Monitor type: **HTTP(s)**
- URL: `https://YOUR-APP.onrender.com/api/ping`
- Interval: **5 minutes**

`/api/ping` is public, answers `{"ok":true,...}` and never touches Neon, so the database can still sleep. The server also pings itself every 10 minutes as a backup.

## How storage works

- **Upload:** the browser makes a 520px preview (a poster frame for videos), then sends the file to `/api/media/upload` in 24 MB parts (retried if one fails). The server assembles it in a temp file and uploads it to the channel with GramJS (up to 2 GB per file). The message id is saved in Neon (`photos.tg_msg_id`, `photos.thumb_msg_id`).
- **Show:** `/api/media/<id>` checks the session and who owns the photo, then streams the bytes from Telegram. `?thumb=1` returns the preview. Responses are cached by the browser.
- **Delete:** removing a photo or event also deletes its messages from the channel.
- **Who sees what:** Pratik sees everything; Ashish only his own plus anything Pratik shared with him, enforced on the server (every query and every media request).
- **Theme:** each person's light / dark choice is saved in Neon (`profiles.theme`) and applied at every login on every device.
- **Edits:** the app updates the screen immediately and sends each change to `/api/ops`; if one fails, a notice appears and the library reloads from Neon. Both of you see each other's changes within about 30 seconds (or on returning to the tab).

Limits to know: Telegram caps a file at 2 GB (4 GB is only for Premium accounts); the free Render disk is temporary, so a very large upload needs that much free temp space while it is being sent; Telegram does not guarantee storage forever, so keep a backup of anything precious.

## Photos and videos posted straight into the channel

Anything you post in the private channel from the Telegram app (photos, videos, or images/videos sent as files) is picked up automatically and shows in the **Lobby** within about a minute (or press **Check Telegram** in the Lobby). For each one the server also makes a small preview from Telegram's own thumbnail and stores it in the channel, like an app upload. From the Lobby you group them with **Add to…** (event or random day).

- Messages posted while the server was asleep are caught up on the next start.
- A quiet channel costs one Telegram request per minute and **no** database query, so Neon can still sleep.
- **Private to the admin:** imported items belong to Pratik, so only Pratik sees them in the Lobby. Ashish sees one only after Pratik shares it (Lobby: the share icon on a tile, or select items and press **Share with Ashish**; **Unshare** takes it back). Shared items become Ashish's own (he can move, edit and delete them) and appear in his Lobby; you still see everything.
- **Send a whole batch to Ashish:** post a plain text message `#in` in the channel. Every photo / video posted after it goes to Ashish's Lobby, until you post `#out` (text only), after which uploads go back to your own Lobby. The `#in` / `#out` messages are only markers and are not imported. The mode is remembered across restarts.
- **Check the mode:** post `#check`. The app replies in the channel (in a quote, lobby name in bold and underline), e.g. "Mode: IN. Uploads go to Ashish's lobby." `#in` and `#out` also get a reply saying what is now on. Replies are only sent for commands posted in the last 10 minutes, so catching up after a restart stays silent. They come from your own Telegram account, usually within seconds. The Lobby shows a small sticky note with these commands (admin only).
- **Send one straight to Ashish:** add `#ashish` to the caption of the post (for an album of photos, the caption on the first photo is enough). The item lands in Ashish's Lobby, he owns it (marked "From Pratik"), and you still see it; **Take back** in your Lobby returns it. The tag is removed from the caption. Posts without the tag stay yours.
- Optional env: `TELEGRAM_SYNC=off` (disable), `TELEGRAM_SYNC_HISTORY=skip` (on the very first run, ignore what is already in the channel).
- Deleting an item in the app only removes it from the library; the file stays in the Telegram channel.

## Events, random days and ownership

- **Auto hand-over:** when Pratik files Ashish's photos / videos into an event or random day that is still his and holds nothing of his own, the event / day goes to Ashish too, so Ashish sees an event card instead of the photos sitting in his Lobby. Mixed events (photos from both people) stay with Pratik.
- **Transfer an event:** in the event's edit window Pratik can hand the whole event (and every photo in it) to Ashish, or take it back. Ashish then sees it with a small badge showing it was created by Pratik.
- **Take back:** photos handed to Ashish (including `#in` / `#ashish` ones) can be taken back with **Take back** (Photos, Lobby or an event). Items Ashish uploaded himself cannot be taken back.
- **Own events only:** Ashish can only file photos into events and random days he owns; the server ignores anything else.

## People in photos (the Circles page, `/circles`)

- **What it does.** The browser looks for faces in your photos (and one preview frame of each video), groups the same person together, and asks **Who is this?**. Naming a group makes a circle with that face as its picture, or you can link the group to a circle you already have, or merge two groups that are the same person. You can also change the picture, rename, hide a group, or take a wrong face out of a person.
- **New media.** Anything added later (Lobby, upload, anywhere) is scanned when the site is quiet. A face that matches a named person shows under **Recent** as *Is this X?*, and the photo only gets that circle after you press **Yes**.
- **Where it runs.** Entirely in the browser with [face-api.js](https://github.com/vladmandic/face-api) (`@vladmandic/face-api`). The three model files live in `public/models` (about 12 MB, downloaded once and cached; they only load after you press *Start scanning*). No pictures leave the site; the database stores each face's position and a 128-number fingerprint.
- **Scanning uses each photo's preview image** (about 320 px), so very small faces in big group shots are skipped. Same-person matching is a best guess: use Merge / Not this person to fix mistakes.
- **Privacy.** Face fingerprints are biometric data. They are stored per user, visible only to that user, and scanning is off until someone turns it on.
- Database: new tables `people`, `faces` and `face_scans` (created automatically on first start). API: `GET/POST /api/faces`.

## Photo dates and circles

- **Date taken, found automatically.** When you drag & drop, paste or pick files, each one is read for its real date: the photo's EXIF (JPEG, HEIC, PNG, WebP), a video's creation time (MP4/MOV), then a date in the file name (`IMG_20230415_…`, WhatsApp, Pixel), then the file's own date. Every file shows where its date came from, and you can change the day and time per file, use **Same day for all**, or **Undo** back to the detected one.
- **Everything sorts by that date.** Event pages, All photos, the Lobby and the Timeline use the date taken (`photos.taken_at`), never the upload time. Photos posted straight into the Telegram channel use the date in their file name, otherwise the time they were posted. *Random upload day* files each photo under the day it was taken. Changing a photo's date moves it to the matching random-day album (events keep their photos).
- **Circles on photos, groups and events.** *Show in circles* appears in the upload dialog, the Lobby (single or selected), the photo viewer (**Date & circles**), selection mode on All photos and on an event page, **Add to…**, new-event forms and **Edit event**. **All** is always on and cannot be turned off, so everything from every circle shows in All. A photo is in a circle if it was picked itself or if its event is. All photos has a **Circle** filter; the Timeline shows only the matching photos of an event when a circle is selected.
- **Moving photos.** Any photo can be moved again, one or many: **Move** in the viewer, **Select** on All photos / an event page / the Lobby, then **Move to…** (an event, a random day, a new event, or back to the **Lobby**). A random day left empty is removed.
- **Captions.** Each file in the upload dialog has an optional caption; a single photo's caption is also in **Date & circles**.
- **Download and copy** replace sharing everywhere: the viewer has **Download** (the original file) and **Copy** (a picture to paste, or the link for a video); selecting photos has **Download** too.
- **Videos.** Browser uploads tell Telegram they are streamable videos (so it makes its own preview). A video posted in Telegram without a preview shows its first frame; if the browser can't play a clip (for example an iPhone HEVC file) the viewer offers the download instead. iPhone `.mov` files are served as `video/mp4` so Chrome plays them.
- Database: one new column, `photos.circle_ids` (added automatically on first start). New edit actions: `setPhotosDate`, `circlePhotos`.

## Media locations (photos and videos)

**Location-only:** capture dates and the existing date-detection flow are unchanged.

### What runs automatically

- On startup, schema migrations add location fields and queue **every existing photo/video**, including Telegram imports. New browser uploads, guest uploads and direct Telegram imports enter the same queue.
- Browser uploads read GPS/XMP/IPTC from the **original before creating a preview**. New original photos are now retained, rather than replacing them with resized JPEGs, so the more complete server reader and future rescans can still see their metadata. This can use more storage/bandwidth. Preview images remain small and metadata-free.
- The server uses bundled **ExifTool** to read EXIF GPS, XMP GPS, QuickTime/iPhone/Android location tags (including ISO 6709), and embedded IPTC/XMP city/state/country fields. It supports photo and video formats recognized by ExifTool. Linux needs Perl (available on normal Render Node images); no global `exiftool` installation is needed. Node 20-compatible `exiftool-vendored` is pinned to the 35.x major.
- A single background job per process downloads one original into a temporary directory, reads it, deletes the temporary copy, and persists the result. Database leases prevent two instances from claiming the same item; abandoned work is reclaimed after ten minutes. Jobs get three automatic attempts with a fifteen-minute retry delay. A normal restart resumes the queue.
- GPS coordinates are reverse-geocoded through **OpenStreetMap Nominatim**, with a database-backed cache and a global lock limiting requests to no more than one per 1.1 seconds across instances. Text-only metadata stays text-only; coordinates are not invented from place names.
- If explicitly enabled, **Google Vision landmark detection** is the final fallback. It receives an existing small preview (a poster for a video), not the whole original. Only high-confidence landmark matches are used, and they stay labelled **suggested** until the user confirms them. This does not inspect every frame of a video and cannot reliably locate arbitrary scenery.

### Controls and choosing an album location

- **Settings → Media locations** (admin): live counts, pause/resume, and retry unknown/failed files. Pausing lets the current file finish. `LOCATION_WORKER=off` disables scanning entirely; restart after changing environment settings.
- **Edit photo** (one item or a selection): view/correct/clear location, select a location from the selected media, or read a **matching Google Photos sidecar JSON**. Sidecar import reads only `geoDataExif`/`geoData` coordinates, never dates. It is an explicit per-item/group choice, not automatic filename matching. Original GPS wins over edited Google geoData; all-zero Takeout placeholders are ignored.
- **Edit event / random day**: choose the group's location from any of its images/videos (preview choices plus a dropdown), or enter it manually. This does not overwrite individual media locations or adjust dates when only location was edited. The same editor is available on Events cards and album pages.
- **Album pages**: filter images/videos by their detected location or “No location found”, and use **Choose album location from photos**. Saved album locations appear on event cards and album headers. Media locations appear in the viewer and place names are searchable.
- Clearing a location is intentional and is not undone by the backfill. A manual correction revokes an in-flight job's lease; supplying coordinates without a name queues only a place-name lookup using those supplied coordinates.

### Environment and privacy

```dotenv
# Automatic metadata scan / old-media backfill (defaults to on)
# LOCATION_WORKER=off
# Coordinate-to-name requests to Nominatim (defaults to on)
# LOCATION_GEOCODING=off
# Recommended: identify your deployment and an operator contact to the public service
# LOCATION_USER_AGENT=NestMemories/2.0 (https://your-app.example; contact: you@example.com)
# Optional maximum original download size, bytes; defaults to Telegram's 2 GB limit
# LOCATION_MAX_BYTES=2147483648
# Optional paid external AI fallback; OFF unless both are set
# LOCATION_LANDMARKS=on
# GOOGLE_VISION_API_KEY=
```

Location is sensitive. It is visible to the **same users who can view the media**, not to the public. Reverse geocoding sends GPS coordinates to Nominatim; optional landmark recognition sends previews to Google and may incur API charges. Disable these integrations if that is unsuitable. Place names © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Respect the public service's usage policy; a very large archive should use a dedicated geocoding service rather than the public endpoint.

**Downloads of originals can contain GPS.** The private preview has no EXIF, but this feature does not scrub metadata from original downloads. Share an intentionally stripped copy outside the app if needed. GPS/AI matches can be wrong or edited and are not proof of where something happened.

Old browser uploads may already be resized/stripped, and Telegram removes metadata from compressed photos. **Deleted metadata cannot be recovered from the stored copy.** Upload an original as a Telegram document, supply a matching sidecar, use an optional landmark suggestion, or select a place manually. The app never substitutes uploader IP, upload date, another photo's GPS or a guessed filename location. If no usable evidence exists, the result is **unknown**.

Run `npm test` for location parsing, real JPEG/XMP/MOV extraction, idempotent migrations, PostgreSQL queue leases/retries, and date-preservation tests. `npm run build` checks the Next.js production bundle. Live Telegram/Nominatim/Google integration still requires your deployment credentials and network access.

## Design

A quiet archive rather than a bold poster: warm paper background (`--bg`), soft cream cards with hairline borders, a serif display face (Playfair Display) for headings, a handwritten face (Caveat) for dates and notes, and Figtree for body copy. Accent colour is terracotta. The page pattern is a faint line-art repeat kept at 5% opacity (`public/bg-pattern.svg`).

Fonts are **self-hosted** in `public/fonts` (no Google Fonts request at build or runtime). Both light and dark themes are defined as CSS variables in `src/styles/01-base.css`.

## Where things live

- `src/server/` – `db.js` (Neon + schema), `library.js` (queries and edits), `telegram.js` (MTProto upload, delete and range streaming), `credentials.js` (passwords).
- `src/app/api/` – `library`, `ops`, `profile`, `password`, `login`, `logout`, `ping`, `media/upload`, `media/[id]`, `media/progress/[id]`.
- `src/core/store.jsx` – the in-memory library, loaded from `/api/library` and synced through `/api/ops`. `src/core/media.js` – previews and chunked upload.
- `src/instrumentation.js` – connects to Telegram and starts the self-ping when the server boots.
- `src/styles/*.css` – the design system, split into 12 numbered files (tokens and base first). They are imported in numbered order from `src/app/layout.jsx`; keep that order, because later rules override earlier ones.
- `public/` – logo, page pattern, favicon, self-hosted fonts.

## Pages

| Route | What it does |
| --- | --- |
| `/` | Home — intro, film-strip slideshow of featured events, recent albums, lobby teaser, "on this day", then a Google-Photos style **All photos** river (year chips, show more) and "By the year" jump cards that fill the full width. |
| `/photos` | **All photos** grouped by year and month, filter by year or source (events / random days / lobby). |
| `/events` | **Events** grouped by year with inline editing on each card (rename, dates, description, delete). Also lists random upload days. |
| `/albums/[id]` | A single event or day: cover print, masonry photos, inline "Edit event" (name, dates, description, kind, delete), comments, neighbour pager. |
| `/login` | Sign in as Pratik or Ashish. |
| `/timeline` | Every event and random day, newest first, grouped by year and month with the author's circle on each card. Desktop: cards alternate either side of a centre line. Phone: the line runs down the left, cards stack one under another and the author circle sits on the line. Pratik gets an Everyone / Pratik / Ashish filter. |
| `/lobby` | Small dense grid of photos waiting for a home, small/large toggle, quick "just added" bar with move-to-event, multi-select to move or delete. |
| `/settings` | Profile (name, email, icon), password change, appearance (light/dark). The admin can edit Ashish's profile and set his password too. |

## Navigation

**Desktop sidebar:** Add memories → Home → Timeline → Events → All photos → Lobby → Settings, with the theme switch and Sign out at the bottom.

**Phone:** the bottom bar is Home, Timeline, **+** (add photos, centre), Events, Photos. Lobby, Settings, theme and Sign out are in the user dropdown at the top right.