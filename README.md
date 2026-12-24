# Nest

A warm, paper-textured photo and video journal built with **Next.js 14 (App Router)** for two people: **Pratik (admin)** and **Ashish**. Login only — no sign-up, no demo data.

Built on a **zero-bandwidth split architecture** so free tiers never get suspended:

- **Vercel (`APP_ROLE=web`)** serves the web UI, authentication, Neon DB reads/writes, presigned Backblaze B2 upload URLs, and 302 media redirects. Zero media bytes stream through Vercel.
- **Backblaze B2 + optional Cloudflare CDN** stores backups of every **original photo/video, preview image, and video hover sprite sheet** with direct browser uploads and `$0` egress via Cloudflare's Bandwidth Alliance.
- **Dual Neon PostgreSQL (`DATABASE_URL` + `DATABASE_URL_BACKUP`)** keeps a primary database and an automatic duplicate mirror database. If primary Neon fails, reads transparently fall back to backup Neon.
- **Render (`APP_ROLE=worker`)** runs heavy background tasks only: Telegram MTProto sync, `ffmpeg` image & video preview thumbnails, video hover sprite sheets, video rotation, two-way **Telegram ↔ Backblaze B2** sync, and Dual Neon mirroring.
- **Telegram Private Channel (MTProto)** remains your permanent archive and instant mobile upload inbox (`#in`, `#out`, `#ashish`, `#check`).

---

## Architecture Overview

```text
                             ┌────────────────────────────────────┐
                             │        User Browser / PWA          │
                             │  (Mobile / PC · Direct PUT & GET)  │
                             └───────┬────────────────────┬───────┘
                                     │                    │
                   UI + Light APIs   │                    │ Direct Media Bytes
                   (JSON / 302 URLs) │                    │ (0 bytes via Vercel/Render!)
                                     ▼                    ▼
                     ┌───────────────────────┐   ┌───────────────────────────┐
                     │        Vercel         │   │  Cloudflare CDN (Optional)│
                     │     APP_ROLE=web      │   │    (B2_CDN_URL, $0 out)   │
                     │                       │   └─────────────┬─────────────┘
                     │ • Next.js App Router  │                 │
                     │ • /api/media/b2-presign│                ▼
                     │ • /api/media/[id] 302 │   ┌───────────────────────────┐
                     │ • /api/ops, /library  │   │        Backblaze B2       │
                     │ • /api/vault, /trash  │   │  (Originals + Thumbs +    │
                     │ • No MTProto/FFmpeg!  │   │   Video Sprite Sheets)    │
                     └──┬─────────────────┬──┘   └─────────────▲─────────────┘
                        │                 │                    │
         Primary /      │                 │ POST /api/worker/  │ Two-Way Sync
         Fallback Read  │                 │ wake (non-blocking)│ (Originals, Thumbs,
                        ▼                 ▼                    │  Sprites)
          ┌──────────────────┐   ┌───────────────────────┐     │
          │    Neon DB #1    │   │        Render         │─────┘
          │   DATABASE_URL   │   │    APP_ROLE=worker    │
          └────────┬─────────┘   │                       │
                   │ Mirror      │ • telegram.js (MTProto│
                   │ Sweep       │ • channelSync.js      │
                   ▼             │ • syncWorker.js (↔B2) │
          ┌──────────────────┐   │ • thumbWorker.js      │
          │    Neon DB #2    │   │   (img+vid <= 500 MB) │
          │DATABASE_URL_BACK │   │ • spriteWorker.js     │
          └──────────────────┘   │   (vid <= 500 MB)     │
                                 └───────────▲───────────┘
                                             │
                                             │ MTProto (Upload / Watch)
                                             ▼
                                 ┌───────────────────────┐
                                 │   Telegram Channel    │
                                 │  (Private Archive &   │
                                 │   #in / #out / #tag)  │
                                 └───────────────────────┘
```

---

## Key Workflows & Flow Charts

### 1. Upload Flow (Website → Backblaze B2 → Render → Telegram)

```text
User picks photo/video
        │
        ├─ File <= 500 MB ──► Browser skips thumbnail & sprite generation (zero CPU!)
        └─ File >  500 MB ──► Browser may build poster/sprites (PC browser fallback)
        │
        ▼
POST /api/media/b2-presign (Vercel) ──► returns signed PUT URL
        │
        ▼
Browser PUTs file directly to Backblaze B2 (0 bytes through Vercel/Render)
        │
        ▼
POST /api/ops (Vercel) saves row in Neon #1
  b2_key = "...", tg_msg_id = 0, tg_sync_status = 'pending', b2_sync_status = 'synced'
        │
        ▼ (non-blocking ping with WORKER_SECRET)
Render syncWorker wakes up:
  1. Downloads file once from B2 to temp disk
  2. Uploads original to Telegram private channel
  3. If <= 500 MB: generates crisp 960px preview (`thumb`) via ffmpeg
     and uploads preview to BOTH Backblaze B2 AND Telegram
  4. If video <= 500 MB: wakes spriteWorker -> builds 5x5 sprite sheets
     and uploads sheets to BOTH Backblaze B2 AND Telegram
  5. Marks tg_sync_status = 'synced', b2_sync_status = 'synced'
  6. Mirrors database changes to Neon #2
```

### 2. Direct Telegram Upload Flow (Telegram App → Render → Backblaze B2)

```text
Photo/video posted to Telegram private channel
        │
        ▼
channelSync.js (Render) detects new message
  • Routes #ashish / #in / #out / #check commands
  • Inserts row in Neon #1 (tg_sync_status = 'synced', b2_sync_status = 'pending')
        │
        ▼
syncWorker.js (Render):
  1. Streams original once from Telegram to temp disk
  2. Uploads original to Backblaze B2
  3. Mirrors thumbnail (or generates preview if <= 500 MB) to B2 + Telegram
  4. Mirrors video sprite sheets to B2 + Telegram (video <= 500 MB)
  5. Marks b2_sync_status = 'synced', b2_synced_at = now()
  6. Mirrors database changes to Neon #2
```

### 3. Viewing Flow & Render-Down Fallback

```text
Browser requests GET /api/media/<id> (or ?thumb=1, or /sprites?sheet=0)
        │
        ▼ (Vercel checks session cookie + owner + strict Private Vault cookie!)
        │
        ├─ Has b2_key / b2_thumb_key / b2Key?
        │     ├─ Regular media + B2_CDN_URL ──► 302 Redirect to Cloudflare CDN ($0 egress)
        │     ├─ Regular media (no CDN)     ──► 302 Redirect to signed B2 GET URL (1h)
        │     └─ Private Vault media        ──► 302 Redirect to signed B2 GET URL (10m, no-store)
        │
        └─ Legacy item (no B2 key yet)      ──► Streams from Telegram with Range support

If Render is suspended / sleeping:
  • Site stays 100% online on Vercel!
  • All B2-synced photos, videos, previews, and sprites load directly from B2/CDN.
  • Any legacy item not yet in B2 falls back to Telegram streaming.
  • New uploads go directly to Backblaze B2 (marked pending_tg_sync).
  • Settings → Storage → Cloud backup & sync auto-detects Render ON/OFF via `/api/ping`.
  • When Render is OFF, your browser can build the exact same 960px previews and 5×5 video sprites 1 by 1 directly into Backblaze B2 with live progress.
  • As soon as Render turns back ON, it automatically stops the browser queue, mirrors everything between B2 ↔ Telegram, and takes back preview/sprite generation (≤ 500 MB).

If Primary Neon #1 fails:
  • Read queries (SELECT) transparently fall back to Neon #2 (DATABASE_URL_BACKUP).
```

### 4. Server vs. Browser Media Processing Rule

| File Size | Image Preview (`thumb`) | Video Poster (`thumb`) | Video Hover Sprites (5×5) |
| --- | --- | --- | --- |
| **≤ 500 MB** (`SPRITE_MAX_MB`) | **Render** (`ffmpeg`) | **Render** (`ffmpeg`) | **Render** (`ffmpeg`) |
| **> 500 MB** | Browser fallback | PC Browser (Settings) | PC Browser (Settings) |
| **Private Vault** | Render/B2 private signed URL | Never public CDN | Memory only in browser |

---

## Project Structure

```text
nest/
├── .env.example                     # All required env var placeholders (no secrets)
├── next.config.js                   # Next.js 14 config
├── render.yaml                      # Render worker blueprint (APP_ROLE=worker)
├── package.json
├── public/
│   ├── fonts/                       # Self-hosted Playfair Display, Caveat, Figtree
│   ├── models/                      # Browser face-api models (Circles feature)
│   ├── sw.js                        # PWA service worker
│   └── *.svg / *.png                # App icons & warm paper pattern
├── scripts/
│   └── generate-session.mjs         # One-time Telegram MTProto session generator
├── src/
│   ├── instrumentation.js           # Boots workers ONLY when APP_ROLE !== 'web'
│   ├── middleware.js                # Auth gate & cookie verification
│   ├── app/
│   │   ├── layout.jsx               # Root layout, theme boot & ordered CSS imports
│   │   ├── page.jsx                 # Home (featured strip, recent, all photos river)
│   │   ├── login/                   # Sign in (+ hidden E/S guest upload doors)
│   │   ├── photos/                  # All photos & videos grid (year/circle filters)
│   │   ├── events/                  # Events & random upload days
│   │   ├── albums/[id]/             # Single event / day page
│   │   ├── timeline/                # Chronological timeline with notes & author dots
│   │   ├── lobby/                   # Unsorted uploads inbox + Telegram commands
│   │   ├── circles/                 # People & face-grouping circles
│   │   ├── favourites/              # Personal starred events & liked media
│   │   ├── vault/                   # PIN-locked Private Vault (folders + subfolders)
│   │   ├── settings/                # Profile, appearance, storage, video previews, bin
│   │   └── api/
│   │       ├── ping/route.js        # Public health check (never wakes Neon)
│   │       ├── login/, logout/      # Session cookie endpoints
│   │       ├── library/route.js     # Slim library loader & version polling
│   │       ├── ops/route.js         # Library mutations (+ wakes worker & backup DB)
│   │       ├── guest-upload/        # Secret login-page upload recorder (B2 or TG)
│   │       ├── vault/route.js       # Strict owner+PIN vault API
│   │       ├── media/
│   │       │   ├── b2-presign/      # NEW: Direct browser -> Backblaze B2 PUT URLs
│   │       │   ├── upload/          # Fallback chunked Telegram upload route
│   │       │   ├── progress/[id]/   # Upload progress polling
│   │       │   └── [id]/
│   │       │       ├── route.js     # Zero-bandwidth 302 B2/CDN or TG Range stream
│   │       │       └── sprites/     # B2/CDN sprite URLs + >500 MB browser gate
│   │       └── worker/
│   │           ├── wake/route.js    # NEW: Timing-safe WORKER_SECRET wake trigger
│   │           └── status/route.js  # NEW: Sync queues + B2 + Dual Neon status
│   ├── components/                  # UI components (VideoPlayer, VaultTab, NoteRich…)
│   ├── core/
│   │   ├── mediaPolicy.mjs          # NEW: Shared <= 500 MB Render rule, APP_ROLE, B2 keys
│   │   ├── media.js                 # Direct B2 PUT + skips browser thumbs <= 500 MB
│   │   ├── spriteGenerator.js       # Uses server sprites; browser only > 500 MB
│   │   ├── store.jsx                # Client state synced via /api/ops
│   │   ├── burnShred.js             # Monochrome burn delete animation
│   │   └── noteFormat.mjs           # Rich notes formatting (bullets, quotes, highlights)
│   ├── server/
│   │   ├── b2.js                    # NEW: Zero-dependency AWS SigV4 Backblaze B2 client
│   │   ├── db.js                    # Primary Neon + Backup Neon read fallback + schema
│   │   ├── dbBackup.js              # NEW: Parameterized Dual Neon mirror sync
│   │   ├── syncWorker.js            # NEW: Two-way Telegram <-> B2 sync worker
│   │   ├── channelSync.js           # Telegram channel watcher (#in/#out/#ashish/#check)
│   │   ├── thumbBuild.mjs           # FFmpeg video & image 960px preview builder
│   │   ├── thumbWorker.js           # Render thumbnail worker (images+videos <= 500 MB)
│   │   ├── spriteBuild.mjs          # FFmpeg 5x5 hover sprite sheet builder
│   │   ├── spriteWorker.js          # Render sprite worker (B2 + Telegram aware)
│   │   ├── telegram.js              # GramJS MTProto client
│   │   ├── library.js               # Queries, RBAC access cache & ops processor
│   │   └── vault.js                 # Private Vault auth, folders & strict isolation
│   └── styles/                      # Numbered layered CSS design system (01..34)
└── tests/                           # Node built-in test runner suite
```

---

## Environment Variables

| Variable | Vercel (`web`) | Render (`worker`) | Description |
| --- | :---: | :---: | --- |
| `APP_ROLE` | `web` | `worker` | Separates frontend/API tier from background workers (`all` for local dev). |
| `AUTH_SECRET` | ✅ | ✅ | Same 32+ char random secret (`openssl rand -hex 32`) on both services. |
| `WORKER_SECRET` | ✅ | ✅ | Shared secret for Vercel → Render `/api/worker/wake` signaling. |
| `RENDER_WORKER_URL` | ✅ | — | Your Render service URL (e.g. `https://nest-worker.onrender.com`). |
| `PRATIK_PASSWORD` | ✅ | ✅ | Initial admin password (Settings override stored hashed in Neon). |
| `ASHISH_PASSWORD` | ✅ | ✅ | Initial member password. |
| `DATABASE_URL` | ✅ | ✅ | Primary Neon PostgreSQL connection string. |
| `DATABASE_URL_BACKUP` | ✅ | ✅ | Duplicate mirror Neon PostgreSQL connection string (different project/region recommended). |
| `B2_KEY_ID` | ✅ | ✅ | Backblaze B2 Application Key ID. |
| `B2_APPLICATION_KEY` | ✅ | ✅ | Backblaze B2 Application Key (keep strictly server-side). |
| `B2_BUCKET` | ✅ | ✅ | Backblaze B2 bucket name. |
| `B2_ENDPOINT` | ✅ | ✅ | S3-compatible endpoint, e.g. `https://s3.us-west-004.backblazeb2.com`. |
| `B2_REGION` | ✅ | ✅ | Bucket region, e.g. `us-west-004`. |
| `B2_CDN_URL` | optional | optional | Cloudflare custom domain pointing to B2 (e.g. `https://media.yourdomain.com`). Never used for Private Vault. |
| `B2_MAX_GB` | optional | optional | Defaults to `10` (free tier). Triggers warning at `85%` and auto-failover at `98%`. |
| `B2_LABEL` | optional | optional | Friendly name shown in **Settings → Storage → Cloud backup & sync**. |
| `B2_2_*` .. `B2_20_*` | optional | optional | Extra Backblaze B2 accounts (`B2_2_KEY_ID`, `B2_2_APPLICATION_KEY`, `B2_2_BUCKET`, `B2_2_ENDPOINT`, `B2_2_REGION`, `B2_2_MAX_GB`, `B2_2_LABEL`, `B2_2_CDN_URL`). New uploads switch automatically when account 1 fills up. |
| `SPRITE_MAX_MB` | — | optional | Defaults to `500`. Videos > this size use PC browser generation. |
| `THUMB_MAX_MB` | — | optional | Defaults to `500`. |
| `TELEGRAM_API_ID` | fallback only | ✅ | From https://my.telegram.org |
| `TELEGRAM_API_HASH` | fallback only | ✅ | From https://my.telegram.org |
| `TELEGRAM_SESSION` | fallback only | ✅ | String generated by `npm run session`. |
| `TELEGRAM_CHAT_ID` | fallback only | ✅ | Private channel id, e.g. `-1001234567890`. |

---

## Local Development

```bash
cp .env.example .env.local   # leave DATABASE_URL empty to use embedded PGlite locally
npm install
npm run dev                  # http://localhost:3000 (APP_ROLE defaults to 'all')
```

Run tests and production build:

```bash
node --test tests/*.test.mjs
npm run build
```

---

## Backblaze B2 Bucket CORS Rule (Required for Direct Uploads & Video Player)

You can click **Enable CORS** directly in **Settings → Storage → Cloud backup & sync**, or in Backblaze B2 → **Buckets → Bucket Settings → CORS Rules**, pick **Share everything in this bucket with every origin** (or apply custom JSON supporting `s3_put`, `s3_get`, `s3_head`):

```json
[
  {
    "corsRuleName": "nest-direct-media",
    "allowedOrigins": ["https://*.vercel.app", "http://localhost:3000"],
    "allowedHeaders": ["*"],
    "allowedOperations": ["s3_put", "s3_get", "s3_head"],
    "exposeHeaders": ["etag", "content-range", "content-length", "accept-ranges"],
    "maxAgeSeconds": 3600
  }
]
```

*(Optionally attach a Cloudflare DNS CNAME proxied through Cloudflare in front of your B2 bucket endpoint and set `B2_CDN_URL` for `$0` egress Bandwidth Alliance delivery.)*

### Adding another Backblaze B2 account when full

Open **Settings → Storage → Cloud backup & sync**. When an account hits **85%** (warning) or **98%** (full), the dashboard shows an alert with a one-click **Copy template** button for the next slot (`B2_2_*`, `B2_3_*`, ... up to `B2_20_*`). Paste those variables into **Vercel** and **Render**, add the CORS rule above to the new bucket, and redeploy. New uploads automatically route to the first account with free space while older files stay readable from their original `b2_account`.

---

## Telegram Channel Commands (Admin)

- `#in` — Route all following uploads posted in the channel straight to Ashish's Lobby.
- `#out` — Switch back to Pratik's Lobby.
- `#ashish` (in caption) — Route just that post (or album) to Ashish's Lobby.
- `#check` — Ask the worker to reply with the current routing mode.

---

## Privacy & Security Highlights

- All Backblaze B2 credentials, Neon URLs, `WORKER_SECRET`, and Telegram MTProto keys stay strictly server-side (`process.env`).
- Browser direct uploads use short-lived server-generated presigned `PUT` URLs with strict MIME/size validation and randomized object keys.
- **Private Vault** items never pass through the public CDN — access is strictly gated by user session + owner + active 15-minute `HttpOnly` PIN unlock cookie and served via short-lived (10 min) signed B2 URLs with `Cache-Control: no-store, private`.
- Vercel ↔ Render wake signaling verifies `WORKER_SECRET` using constant-time comparison (`crypto.timingSafeEqual`).
- Every SQL query (primary and backup mirror) is strictly parameterized.