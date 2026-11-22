# Nest

A warm, paper-textured photo journal built with Next.js (App Router) for two people: **Pratik (admin)** and **Ashish**. Login only, no sign-up. Photos and events are still stored in the browser (no database yet).

## Run

```bash
npm install
npm run dev      # http://localhost:3000
npm run build && npm start
```

## Login

Two fixed accounts, no sign-up. Set three environment variables (copy `.env.local.example` to `.env.local` locally, or add them in Vercel › Settings › Environment Variables):

| Variable | What it is |
| --- | --- |
| `AUTH_SECRET` | 32+ random characters, signs the login cookie (`openssl rand -hex 32`) |
| `PRATIK_PASSWORD` | Pratik's password |
| `ASHISH_PASSWORD` | Ashish's password |

Without them nobody can sign in. Sessions last 30 days (HTTP-only cookie). `src/middleware.js` sends every signed-out request to `/login`, and the root layout checks the cookie again.

**Changing passwords from Settings (optional).** The three variables above are the starting passwords. To let people change them in the app, add a Redis database to the project: in Vercel open **Storage › Marketplace › Upstash for Redis**, create one and connect it to this project (Vercel adds `KV_REST_API_URL` and `KV_REST_API_TOKEN` for you), then redeploy. A changed password is stored as a salted PBKDF2 hash and takes priority over the environment variable. Everyone changes their own password (the current one is required); Pratik can also set Ashish's without knowing his. Until Redis is connected, the Password form in Settings says it isn't switched on and the environment passwords keep working. People already signed in stay signed in until their 30-day session ends.

**Who sees what.** Every event, random day and photo is stamped with the user who made it (anything from before accounts counts as Pratik's). Pratik sees everything, and Ashish's items carry a gold **A** circle (Timeline, Events, Lobby, All photos, album pages). Ashish only sees his own, in the same places. 

> Data still lives in each browser's `localStorage`, so this separation is a display rule, not a security boundary, and Pratik and Ashish will not see each other's uploads from different devices. Real sharing needs the Neon + Telegram storage; stamp rows with an `owner` column and filter on the server.

## Deploy to Vercel

Push the folder to a Git repo and import it in Vercel, or run `vercel` from this folder. Vercel detects Next.js automatically.

## Design

A quiet archive rather than a bold poster: warm paper background (`--bg`), soft cream cards with hairline borders, a serif display face (Playfair Display) for headings, a handwritten face (Caveat) for dates and notes, and Figtree for body copy. Accent colour is terracotta. The page pattern is a faint line-art repeat kept at 5% opacity (`public/bg-pattern.svg`).

Fonts are **self-hosted** in `public/fonts` (no Google Fonts request at build or runtime). Both light and dark themes are defined as CSS variables in `src/app/globals.css`.

## Where things live

- `public/nest-icon.svg` – logo. `public/bg-pattern.svg` – faint repeating page background. `public/favicon.svg` – tab icon. `public/fonts/*` – woff2 files.
- `src/data/library.json` – demo data (3 years, events, random upload days, lobby photos, comments). Regenerate it with `npm run data` (script: `scripts/generate-data.mjs`).
- `src/lib/store.jsx` – in-memory library plus your profile. Uploads, comments, moves, edits, name/email are saved in the browser's `localStorage`, so they survive a refresh on the same device. Use Settings › Reset demo data to start over.
- `src/app/globals.css` – the whole design system: tokens, layout, cards, timeline, lobby, modals.
- Demo photos load from picsum.photos. Photos you upload are resized in the browser and kept as data URLs.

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
