# Nest

A warm, paper-textured photo journal built with Next.js (App Router). Fully frontend: no database, no backend, no environment variables.

## Run

```bash
npm install
npm run dev      # http://localhost:3000
npm run build && npm start
```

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
| `/timeline` | **Yearbook view**: one chapter per year — big year numeral, scrapbook cards taped to the page, then a "days in between" strip. A year rail tracks your position. |
| `/lobby` | Small dense grid of photos waiting for a home, small/large toggle, quick "just added" bar with move-to-event, multi-select to move or delete. |
| `/settings` | Profile (name, email, password), appearance (light/dark), library stats, export JSON, reset, quick links. |

## Sidebar (desktop)

Add photos is the first item, directly under the logo (as is the floating pill's centre button on mobile). Order: Add photos → Home → All photos → Events → Timeline → Lobby → Settings. The theme switch sits **above** the profile card at the bottom; the profile card shows the current name and email and links to Settings.
