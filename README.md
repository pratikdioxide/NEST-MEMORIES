# Nest

A playful photo shelf built with Next.js (App Router). Fully frontend: no database, no backend, no environment variables.

## Run

```bash
npm install
npm run dev      # http://localhost:3000
npm run build && npm start
```

## Deploy to Vercel

Push the folder to a Git repo and import it in Vercel, or run `vercel` from this folder. Vercel detects Next.js automatically.

## Where things live

- `public/nest-icon.svg` – logo. `public/bg-pattern.svg` – repeating page background. `public/favicon.svg` – tab icon built from the logo.
- `src/data/library.json` – demo data (3 years, events, random upload days, lobby photos, comments). Regenerate it with `npm run data` (script: `scripts/generate-data.mjs`).
- `src/lib/store.jsx` – in-memory library. Uploads, comments, moves and edits are saved in the browser's localStorage, so they survive a refresh on the same device. Use Manage › Reset demo data to start over.
- Demo photos load from picsum.photos. Photos you upload are resized in the browser and kept as data URLs.

## Pages

`/` home · `/timeline` · `/albums/[id]` · `/lobby` · `/settings` (Manage)
