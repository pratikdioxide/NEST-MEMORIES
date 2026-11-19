# Nest

A private memorial gallery for the people you remember.

- **Telegram** stores every photo and video (originals, not compressed).
- **Neon** (Postgres) stores only the index: ids, dates, captions and albums.
- **Vercel** hosts the site. No other server is needed.
- Calm sky colors, albums with dates, a full-screen viewer, and a layout that works on phones and computers.

```
 Browser ──► Vercel (Next.js pages + API routes) ──► Neon (index, albums, rate limits)
    │                    │
    │                    ├──► Telegram Bot API ──► private channel (the actual files)
    │                    └──► Vercel Blob (temporary staging while uploading, deleted right after)
    └── Telegram posts ──► /api/telegram webhook ──► Lobby (unsorted)
```

---

## Contents

1. [Features](#features)
2. [How it works](#how-it-works)
3. [What you need](#what-you-need)
4. [Setup, step by step](#setup-step-by-step)
5. [Environment variables](#environment-variables)
6. [Using the site](#using-the-site)
7. [Limits](#limits)
8. [Telegram notes](#telegram-notes)
9. [Security](#security)
10. [API reference](#api-reference)
11. [Project structure](#project-structure)
12. [Customizing](#customizing)
13. [Troubleshooting](#troubleshooting)
14. [Backups and known limitations](#backups-and-known-limitations)

---

## Features

| Area | What it does |
|---|---|
| Login | One password for family (view only) and one for admin (upload and manage). Cookie lasts 30 days. Wrong guesses are rate limited. |
| Home | Bento layout: automatic slideshow titled with the album name, year chips, album cards filled with their photos, and the Lobby pile. |
| Viewer | Full screen. Arrow keys, swipe on phones, preloads the next photo, download original, video playback. Admin can edit caption and date, or delete. |
| Upload | Drag and drop many files. Original quality. Date comes from the photo's EXIF date. Queue with progress and automatic retries. |
| Lobby | Every photo that is not in an album waits here (Telegram posts and uploads with no album). Select many, choose an album, move them in. |
| Albums | Every photo lives in an album. Each album has a date you can edit, and shows when it was made. Filter by year or name. |
| Limits | File size, batch size, upload rate, login attempts, page size. All configurable. See [Limits](#limits). |

---

## How it works

**Uploading from the website (admin)**

1. The browser reads the photo's EXIF date and makes a small 320 px thumbnail. The original is **not** touched.
2. The browser uploads the original straight to **Vercel Blob** (a private, temporary store). This avoids Vercel's 4.5 MB request body limit.
3. The browser calls `/api/upload/finalize`. The server copies the file from Blob into your **Telegram channel** (as a document, so Telegram keeps the exact bytes), saves the Telegram `file_id` and details in **Neon**, then deletes the temporary Blob copy.
4. The photo appears in its album, or in the Lobby if you chose no album.

**Posting directly in Telegram**

1. You post a photo or video in the channel (from your phone, for example).
2. Telegram calls `/api/telegram` (the webhook). The site saves it in Neon with status `lobby`.
3. Open **Lobby** on the site, select the photos, choose an album (and an optional date), and move them into it.

**Viewing (any device)**

1. After login the page asks `/api/media` for the next batch of rows from Neon. No images are stored in Neon, only ids.
2. Each thumbnail is requested from `/api/file/<id>?kind=thumb`. The server asks Telegram for a fresh download link and streams the image. The bot token and Telegram ids never reach the browser.
3. The browser keeps each file for a year (`Cache-Control: private`). A new device downloads each thumbnail once.
4. Clicking a photo loads the original from `/api/file/<id>?kind=full`.

**Why three services?** Telegram has free, large storage but cannot list its own history, so Neon keeps the index. Vercel cannot accept big uploads in one request, so Blob is used for a few seconds as a hand-off.

---

## What you need

All of these have free plans that are enough for a family memorial.

- A **Telegram** account
- A **Neon** account (https://neon.tech)
- A **Vercel** account (https://vercel.com)
- A **GitHub** account (to deploy from)
- **Node.js 20.6 or newer** on your computer (https://nodejs.org)

---

## Setup, step by step

### 1. Create the Telegram bot and channel

1. In Telegram, open **@BotFather**, send `/newbot`, follow the questions, and copy the **bot token**. It looks like `123456789:AAH...`.
2. Create a **private channel** (New channel, choose Private).
3. Open the channel, then **Administrators, Add administrator**, and add your bot. Turn on **Post messages** and **Delete messages**.
4. Post any message in the channel (for example "hello").
5. Find the **channel id**. In your browser open:
   `https://api.telegram.org/bot<YOUR_TOKEN>/getUpdates`
   Look for `"chat":{"id":-100...` . The number starting with `-100` is the channel id.
   If the result is empty, post another message and reload. (This only works while no webhook is set, so do it now, before step 8.)

### 2. Create the Neon database

1. In Neon create a project. Copy the **connection string** (Dashboard, Connect). It looks like `postgresql://user:pass@ep-xxx-pooler.region.aws.neon.tech/neondb?sslmode=require`.

### 3. Get the code and install

```bash
unzip nest.zip && cd nest
npm install
cp .env.example .env.local
```

### 4. Fill in `.env.local`


Make long random values for the secrets, for example:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 5. Create the database tables

```bash
npm run db:init
```

You can run it again any time; it only creates what is missing.

### 6. Push to GitHub and import into Vercel

1. Create a new GitHub repository and push this folder (`.env.local` is ignored by git, so your secrets stay private).
2. In Vercel: **Add New, Project**, pick the repository, and deploy.

### 7. Add the Blob store and environment variables on Vercel

1. In your Vercel project open **Storage, Create, Blob**. Choose **Private** access, and connect it to the project. Vercel adds the Blob variables automatically (either `BLOB_READ_WRITE_TOKEN`, or `BLOB_READ_WRITE_TOKEN_STORE_ID` and `BLOB_READ_WRITE_TOKEN_WEBHOOK_PUBLIC_KEY`; the site understands both).
2. Open **Settings, Environment Variables** and add every variable from your `.env.local` (except the Blob variables, which are already there).
3. **Redeploy** (Deployments, the three dots, Redeploy) so the new variables apply.

### 8. Connect Telegram to your site (webhook)

Replace the address with your real Vercel address:

```bash
npm run webhook:set -- https://your-site.vercel.app
npm run webhook:info
```

`webhook:info` should show your URL and no `last_error_message`.

### 9. Try it

1. Open your site and log in with `ADMIN_PASSWORD`.
2. **Upload** a photo. It appears in its album (or in the Lobby if you chose none) and in your Telegram channel.
3. Post a photo in the Telegram channel (send it as **File**, see [Telegram notes](#telegram-notes)). It appears in the **Lobby** within a few seconds.
4. Share `VIEWER_PASSWORD` with family.

### Run it on your own computer (optional)

```bash
npm run dev      # http://localhost:3000
```

Uploads need the Blob variables and a reachable site. For local tests run `vercel link` and `vercel env pull .env.local`, or copy the Blob variables from Vercel into `.env.local`. The Telegram webhook only works on the deployed site.

---

## Environment variables

| Variable | Required | Default | What it does |
|---|---|---|---|
| `DATABASE_URL` | yes | | Neon connection string |
| `TELEGRAM_BOT_TOKEN` | yes | | Bot token from @BotFather |
| `TELEGRAM_CHANNEL_ID` | yes | | Channel id, starts with `-100` |
| `TELEGRAM_WEBHOOK_SECRET` | yes | | Random string; Telegram sends it back so only Telegram can call the webhook |
| `ADMIN_PASSWORD` | yes | | Can upload, sort the Lobby, edit, delete |
| `VIEWER_PASSWORD` | yes | | Can only look |
| `SESSION_SECRET` | yes | | 16+ random characters; signs the login cookie |
| `BLOB_READ_WRITE_TOKEN` or `BLOB_STORE_ID` | yes | auto on Vercel | Temporary upload staging. Newer stores add `BLOB_READ_WRITE_TOKEN_STORE_ID` and `BLOB_READ_WRITE_TOKEN_WEBHOOK_PUBLIC_KEY` instead of a token; both forms work. |
| `SITE_NAME` | no | `Nest` | Name in the browser tab |
| `SITE_QUOTE` | no | a short line | Shown on the Home page |
| `DELETE_FROM_TELEGRAM` | no | `true` | Set `false` to keep the Telegram post when you delete from the site |

Limit variables are listed in the next section.

---

## Limits

Every limit lives in `lib/limits.ts` and can be changed with an environment variable. Where two places enforce a limit (browser and server), the server is the one that counts.

| Limit | Default | Variable | Enforced in |
|---|---|---|---|
| Max photo size | 20 MB | `MAX_PHOTO_MB` | browser, token route, finalize route |
| Max video size | 20 MB | `MAX_VIDEO_MB` | browser, token route, finalize route |
| Files per upload session | 50 | `MAX_FILES_PER_BATCH` | browser |
| Files uploaded in parallel | 2 (max 4) | `UPLOAD_CONCURRENCY` | browser |
| Uploads per hour (all admins) | 300 | `UPLOADS_PER_HOUR` | `/api/upload/token` (Neon counter) |
| Wrong passwords per IP | 5 | `LOGIN_ATTEMPTS` | `/api/auth/login` (Neon counter) |
| Lockout window | 15 min | `LOGIN_WINDOW_MIN` | `/api/auth/login` |
| Caption length | 1000 chars | fixed (Telegram limit) | server |
| Photos per page | 60 (max 100) | `PAGE_SIZE` | `/api/media` |
| Items per bulk action | 200 | fixed | `/api/media` PATCH and DELETE |
| Login lifetime | 30 days | `SESSION_DAYS` | cookie |
| Telegram "slow down" retries | 4 | `TELEGRAM_MAX_RETRIES` | `lib/telegram.ts` |
| Longest single wait for Telegram | 15 s | `TELEGRAM_MAX_WAIT_SEC` | `lib/telegram.ts` |

**Hard limits you cannot raise**

| Limit | Why |
|---|---|
| **20 MB per file** | A Telegram bot can only download files up to 20 MB, so bigger files could be stored but never shown on the site. `MAX_PHOTO_MB` and `MAX_VIDEO_MB` are capped at 20. |
| **4.5 MB request body on Vercel** | The reason uploads go through Vercel Blob and not through an API route. |
| **About 20 messages per minute to one channel** | Telegram's rule. About 50 photos take 2 to 3 minutes. |
| **Function time** | `finalize` asks for up to 60 s and the file route for 30 s. If your Vercel plan allows less, lower the file size limits. |

**How rate limiting works.** `lib/ratelimit.ts` keeps a counter per key (for example `login:1.2.3.4`) in the `rate_limits` table in Neon with a reset time. Because it lives in the database it works across all serverless instances. Old rows are cleaned up automatically.

**What happens when Telegram says "slow down" (HTTP 429).** The server waits the time Telegram asks for (up to `TELEGRAM_MAX_WAIT_SEC`) and retries up to `TELEGRAM_MAX_RETRIES` times. If it still cannot continue, it answers the browser with 429 and a `retryAfter` value. The browser waits that long and tries again, up to 6 times, so a big batch finishes by itself. Files that already finished are saved and are never repeated.

**Not limited by this app:** thumbnail and photo loading (`/api/file`). It is protected by the login, and the browser caches each file for a year, so repeat views do not call Telegram. Telegram's own limits are far above what a family site will reach.

---

## Using the site

**Upload photos.** Upload page, drop files, optionally pick an album and write a caption for the whole batch, press Upload. Keep the page open until every file shows Done. Files that failed show the reason; fix it and add them again.

**Dates.** Photos are ordered by the date they were taken (EXIF). If a file has none, the file's modified date is used. You can change the date later in the viewer (pencil icon) or in bulk in the Lobby. Dates are stored as the camera's clock time, so a photo taken at 11:30 pm stays on that day in every time zone.

**Post from Telegram.** Post in the channel. Send photos as **File** to keep the original quality. Posts arrive in the **Lobby**. Select some, choose an album and an optional photo date, and press **Move to album**. If you leave the date empty, the Telegram post date is kept.

**Albums.** Albums page, create an album with a name and a date, then pick it on upload or in the Lobby. Open an album and press **Edit album** to rename it or change its date (a checkbox can also give every photo in it that date). Photos without an album stay in the Lobby.

**Delete.** Open a photo, press the trash icon. It is removed from the site and, unless `DELETE_FROM_TELEGRAM=false`, from the channel too. In the Lobby you can delete many at once.

**Slideshow.** On Home, the round play button on the left edge of the big photo starts an automatic slideshow.

---

## Telegram notes

- **Send as File.** A photo sent the normal way is recompressed by Telegram (about 1280 px). The website upload always sends the original as a document, so it is never recompressed. When you post from your phone, choose **File** (Android: attach, File; iPhone: attach, File).
- **20 MB limit.** Bigger files stay in Telegram but cannot be shown on the site. The viewer says so and tells you to open them in Telegram. Compress videos before uploading.
- **Thumbnails.** Telegram makes the small preview image itself. For website uploads the browser also sends a 320 px thumbnail. If a file has no thumbnail, the site uses the original instead (slower, but works).
- **Formats.** JPG, PNG, WebP, GIF, AVIF, MP4, MOV and WebM. HEIC (iPhone) is not shown by most browsers. Choose "Most Compatible" in the iPhone camera settings, or convert to JPG first.
- **Video seeking.** Videos stream with range requests. If you notice that jumping forward is slow, the video may need to be re-encoded as MP4 (H.264).
- **Deleted in Telegram.** Telegram does not tell bots when a message is deleted, so a photo deleted directly in Telegram stays on the site until you delete it there.
- **Duplicates.** The same file uploaded twice is detected and the extra copy is removed from the channel.
- **Media groups.** Albums posted together in Telegram arrive as separate items in the Lobby.

---

## Security

- Every page and every API route needs a valid login cookie (httpOnly, signed with `SESSION_SECRET`, `Secure` in production). Nothing is public.
- The two roles are checked on the server for every action. Viewers cannot upload, edit, delete or see the Lobby.
- The Telegram bot token and `file_id`s are never sent to the browser. Files are streamed through `/api/file`.
- The webhook rejects any request that does not carry `TELEGRAM_WEBHOOK_SECRET`.
- Passwords are compared in constant time. Wrong guesses are limited per IP.
- Temporary upload files are stored in a private Blob store and deleted right after they reach Telegram. If an upload fails halfway, the leftover temporary file can be removed from the Vercel Storage page.
- The site asks search engines not to index it (`noindex`). Keep the Telegram channel **private**.
- Change the passwords by editing the variables in Vercel and redeploying. Changing `SESSION_SECRET` logs everyone out.

---

## API reference

All routes need the login cookie unless noted. Admin means the admin password was used.

| Route | Method | Who | Purpose |
|---|---|---|---|
| `/api/auth/login` | POST `{password}` | public, rate limited | Log in, sets cookie |
| `/api/auth/logout` | POST | any | Log out |
| `/api/media` | GET `?status&album&q&cursor&limit` | any (`status=lobby`: admin) | List items, newest first, cursor paging (lobby = no album) |
| `/api/media` | PATCH `{ids, caption?, takenAt?, albumId?}` | admin | Edit or move items |
| `/api/media` | DELETE `{ids}` | admin | Delete items |
| `/api/file/:id?kind=thumb\|full[&download=1]` | GET | any | Stream a file from Telegram, supports `Range` |
| `/api/albums` | GET / POST `{name, date}` | any / admin | List and create albums |
| `/api/albums/:id` | PATCH `{name?, date?, applyToPhotos?}` | admin | Rename an album or change its date |
| `/api/upload/token` | POST | admin, rate limited | Permission to put one file in temporary Blob storage |
| `/api/upload/finalize` | POST | admin | Move the file from Blob to Telegram and save it |
| `/api/telegram` | POST | Telegram only (secret header) | Webhook that fills the Lobby |

---

## Project structure

```
app/
  api/                 API routes (see above)
  (app)/               pages behind the login: Home, albums, lobby, upload
  login/               login page
  globals.css          Calm sky theme, bento layout, mobile layout, scrollbar
  icon.svg             favicon (your bird on a sky-blue tile)
components/            Viewer, Gallery, HomeBento, Uploader, LobbyManager, Shell, Forms
lib/
  limits.ts            every limit in one file
  ratelimit.ts         counters stored in Neon
  telegram.ts          Bot API calls, retries, message parsing
  auth.ts, http.ts     cookie login and small helpers
  db.ts, media.ts, site.ts, format.ts
db/schema.sql          tables
scripts/
  init-db.mjs          creates the tables
  set-webhook.mjs      sets or shows the Telegram webhook
public/nest-bird.svg   the original white bird icon
```

---

## Customizing

- **Colors.** Edit the variables at the top of `app/globals.css` (`--frame`, `--a1`, `--a2`, `--acc`, `--deep`, `--ink`).
- **Fonts.** Change the Google Fonts link in `app/layout.tsx` and the `--serif` and `--sans` variables.
- **Icon.** Replace `app/icon.svg` and `public/icon.svg`. The original white bird is in `public/nest-bird.svg` (CC0 from SVG Repo).

---

## Troubleshooting

| Problem | Fix |
|---|---|
| Home shows "Almost ready" | `DATABASE_URL` is missing or the tables do not exist. Run `npm run db:init`. |
| Login says the passwords are not set | Add `ADMIN_PASSWORD` and `VIEWER_PASSWORD` in Vercel and redeploy. |
| "Too many tries" at login | Wait for the lockout window, or raise `LOGIN_ATTEMPTS`. |
| Upload fails at the first step | The Blob store is missing or not connected to the project, or none of the Blob variables exist. Open `/api/upload/token` as admin to see what is missing, connect the store under Storage, and redeploy. Make sure the store has **Private** access. |
| Upload says "Telegram did not return the file" | Check the bot is an admin of the channel with **Post messages**, and that `TELEGRAM_CHANNEL_ID` starts with `-100`. |
| Posts in Telegram never reach the Lobby | Run `npm run webhook:info`. The URL must be your site, with no error. Re-run `webhook:set` after changing the domain or `TELEGRAM_WEBHOOK_SECRET`. |
| `getUpdates` is empty when finding the channel id | A webhook is already set. Run `https://api.telegram.org/bot<TOKEN>/deleteWebhook`, post a message, read `getUpdates`, then set the webhook again. |
| Photo opens but the video will not play | Larger than 20 MB, or an unusual codec. Re-encode as MP4 (H.264) under 20 MB. |
| Pictures are slow the very first time on a new device | Normal. Each thumbnail is fetched from Telegram once, then the browser keeps it. |
| Photo shows the wrong day | Open it, press the pencil, fix the date. Files without EXIF use the file's modified date. |
| `node: bad option: --env-file` | Update Node.js to 20.6 or newer. |

---

## Backups and known limitations

- Telegram is not a guaranteed archive. Keep the original files on a drive or cloud storage too.
- Neon holds the index. If you lose the database you lose titles, dates and albums (the files stay in Telegram). Neon keeps a history you can restore from; check your plan.
- Only the admin can upload from the site. Family members can post in the channel only if you make them channel admins.
- The first thumbnail load on each new device goes through a serverless function, so very large albums load a little slower the first time.
- This is built for a family-sized collection (thousands of photos), not for public traffic.

---

Credits: bird icon from SVG Repo (CC0).
