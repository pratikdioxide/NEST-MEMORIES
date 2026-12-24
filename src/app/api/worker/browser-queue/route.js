/* Admin-only offline browser media builder queue (used strictly when Render worker is OFF).
   - GET returns non-vaulted Backblaze B2 items missing preview thumbnails or video hover sprites,
     along with short-lived signed direct B2 GET URLs (zero bytes through Vercel, clean CORS).
   - POST persists browser-generated direct-to-B2 thumbnail keys and 5x5 sprite metadata into Neon DB.
   Never exposes B2 secrets or touches Private Vault media. */
import { NextResponse } from 'next/server';
import { dbConfigured, query } from '../../../../server/db';
import { b2Configured, isValidB2AccountId, presignGetUrl } from '../../../../server/b2';
import { bumpVersion, clearAccessCache } from '../../../../server/library';
import { requireApiUser } from '../../../../server/sessions';
import { probeRenderWorker } from '../../../../server/renderProbe';
import { isAdmin } from '../../../../core/users';
import { isSafeB2Key, shouldGenerateInBrowser } from '../../../../core/mediaPolicy.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_ITEMS = 60;
const MAX_SHEETS = 12;

function isSameOrigin(req) {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  const host = (req.headers.get('x-forwarded-host') || req.headers.get('host') || '').toLowerCase();
  if (!host) return false;
  try {
    return new URL(origin).host.toLowerCase() === host;
  } catch {
    return false;
  }
}

export async function GET(req) {
  const me = await requireApiUser(req);
  if (!me || !isAdmin(me)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!dbConfigured()) {
    return NextResponse.json({ error: 'Database not configured' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!b2Configured()) {
    return NextResponse.json({ renderWorker: await probeRenderWorker(), count: 0, items: [], b2Configured: false }, { headers: { 'Cache-Control': 'no-store' } });
  }

  try {
    const [renderWorker, { rows }, { rows: countRows }] = await Promise.all([
      probeRenderWorker(),
      query(
        `select id, owner, name, kind, mime, size, duration, b2_key, b2_account, b2_thumb_key, sprite_meta, edited_v
         from photos
         where deleted_at is null
           and vault_owner is null
           and b2_key is not null
           and (b2_thumb_key is null or (kind = 'video' and sprite_meta is null))
         order by created_at desc
         limit $1`,
        [MAX_ITEMS]
      ),
      query(
        `select count(*)::int as total
         from photos
         where deleted_at is null
           and vault_owner is null
           and b2_key is not null
           and (b2_thumb_key is null or (kind = 'video' and sprite_meta is null))`
      ),
    ]);

    const items = rows.map((r) => {
      const accountId = isValidB2AccountId(r.b2_account) ? r.b2_account : 'b2_1';
      let readUrl = null;
      try {
        readUrl = presignGetUrl({ key: r.b2_key, accountId, expiresSec: 1800 });
      } catch {
        readUrl = null;
      }
      return {
        id: r.id,
        name: r.name || r.id,
        kind: r.kind === 'video' ? 'video' : 'image',
        mime: r.mime || '',
        size: Number(r.size) || 0,
        duration: Number(r.duration) || 0,
        b2Account: accountId,
        editedV: Number(r.edited_v) || 0,
        needsThumb: !r.b2_thumb_key,
        needsSprites: r.kind === 'video' && !r.sprite_meta,
        readUrl,
      };
    }).filter((x) => Boolean(x.readUrl));

    return NextResponse.json(
      {
        renderWorker,
        b2Configured: true,
        count: countRows[0]?.total || items.length,
        items,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (e) {
    console.error('[browser-queue] GET failed:', e?.message || e);
    return NextResponse.json({ error: 'Could not load offline queue.' }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }
}

export async function POST(req) {
  if (!isSameOrigin(req)) return NextResponse.json({ error: 'Invalid origin' }, { status: 403 });
  const me = await requireApiUser(req);
  if (!me || !isAdmin(me)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!dbConfigured()) return NextResponse.json({ error: 'Database not configured' }, { status: 503 });

  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }

  const id = String(body?.id || '').slice(0, 80);
  if (!id) return NextResponse.json({ error: 'Missing id' }, { status: 400 });

  const { rows } = await query(
    `select id, owner, kind, size, b2_key, b2_account, vault_owner, deleted_at
     from photos where id = $1 limit 1`,
    [id]
  );
  const row = rows[0];
  if (!row || row.deleted_at || row.vault_owner) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  // Only accept browser-built previews/sprites for <= 500 MB when Render is actually offline.
  const rw = await probeRenderWorker();
  if (rw.online && !shouldGenerateInBrowser(row.size)) {
    return NextResponse.json({ saved: false, reason: 'render-online' }, { status: 409 });
  }

  const accountId = isValidB2AccountId(body?.b2Account)
    ? body.b2Account
    : (isValidB2AccountId(row.b2_account) ? row.b2_account : 'b2_1');

  const action = String(body?.action || '');
  if (action === 'save-thumb') {
    const b2ThumbKey = String(body?.b2ThumbKey || '').trim();
    if (!isSafeB2Key(b2ThumbKey) || !b2ThumbKey.startsWith('thumbs/')) {
      return NextResponse.json({ error: 'Invalid thumbnail key' }, { status: 400 });
    }
    await query(
      `update photos set b2_thumb_key = $2, thumb_ver = 2, thumb_error = null, thumb_tries = 0 where id = $1`,
      [id, b2ThumbKey]
    );
    clearAccessCache();
    await bumpVersion(); // open tabs reload the library and show the new preview
    return NextResponse.json({ saved: true, b2ThumbKey }, { headers: { 'Cache-Control': 'no-store' } });
  }

  if (action === 'save-poster-only') {
    if (row.kind !== 'video') return NextResponse.json({ error: 'Not a video' }, { status: 400 });
    await query(
      `update photos set sprite_meta = $2::jsonb, sprite_auto = false, sprite_error = null, sprite_tries = 0 where id = $1`,
      [id, JSON.stringify({ mode: 'poster', reason: String(body?.reason || 'short').slice(0, 40) })]
    );
    clearAccessCache();
    await bumpVersion(); // open tabs reload the library and show the new preview
    return NextResponse.json({ saved: true, mode: 'poster' }, { headers: { 'Cache-Control': 'no-store' } });
  }

  if (action === 'save-sprites') {
    if (row.kind !== 'video') return NextResponse.json({ error: 'Not a video' }, { status: 400 });
    const meta = body?.meta;
    if (!meta || !Array.isArray(meta.sheets) || !Array.isArray(meta.cues) || !meta.sheets.length || meta.sheets.length > MAX_SHEETS) {
      return NextResponse.json({ error: 'Invalid sprite metadata' }, { status: 400 });
    }
    const savedSheets = [];
    const b2SpriteKeys = [];
    for (let i = 0; i < meta.sheets.length; i += 1) {
      const s = meta.sheets[i];
      const key = String(s?.b2Key || '').trim();
      if (!isSafeB2Key(key) || !key.startsWith('sprites/')) {
        return NextResponse.json({ error: `Invalid sprite key (${i})` }, { status: 400 });
      }
      const sAcc = isValidB2AccountId(s?.b2Account) ? s.b2Account : accountId;
      b2SpriteKeys.push(key);
      savedSheets.push({
        index: i,
        cols: Math.min(10, Math.max(1, Number(s.cols) || 5)),
        rows: Math.min(10, Math.max(1, Number(s.rows) || 5)),
        width: Math.min(2000, Math.max(1, Number(s.width) || 800)),
        height: Math.min(2000, Math.max(1, Number(s.height) || 450)),
        count: Math.min(100, Math.max(1, Number(s.count) || 25)),
        startIdx: Math.max(0, Number(s.startIdx) || 0),
        endIdx: Math.max(0, Number(s.endIdx) || 0),
        msgId: 0,
        b2Key: key,
        b2Account: sAcc,
      });
    }
    const sanitizedMeta = {
      version: 1,
      interval: Math.max(1, Number(meta.interval) || 2),
      cols: Math.min(10, Math.max(1, Number(meta.cols) || 5)),
      rows: Math.min(10, Math.max(1, Number(meta.rows) || 5)),
      perSheet: Math.min(100, Math.max(1, Number(meta.perSheet) || 25)),
      tileW: Math.min(320, Math.max(40, Number(meta.tileW) || 160)),
      tileH: Math.min(320, Math.max(40, Number(meta.tileH) || 90)),
      duration: Math.max(0, Number(meta.duration) || 0),
      frameCount: Math.min(500, Math.max(1, Number(meta.frameCount) || meta.cues.length)),
      sheets: savedSheets,
      cues: meta.cues.slice(0, 500).map((c, idx) => ({
        index: idx,
        start: Number(c.start) || 0,
        end: Number(c.end) || 0,
        sheet: Math.max(0, Math.min(savedSheets.length - 1, Number(c.sheet) || 0)),
        col: Math.max(0, Number(c.col) || 0),
        row: Math.max(0, Number(c.row) || 0),
        x: Math.max(0, Number(c.x) || 0),
        y: Math.max(0, Number(c.y) || 0),
      })),
    };
    await query(
      `update photos set sprite_meta = $2::jsonb, b2_sprite_keys = $3::jsonb, sprite_auto = false, sprite_error = null, sprite_tries = 0 where id = $1`,
      [id, JSON.stringify(sanitizedMeta), JSON.stringify(b2SpriteKeys)]
    );
    clearAccessCache();
    await bumpVersion(); // open tabs reload the library and show the new preview
    return NextResponse.json({ saved: true, sheets: savedSheets.length }, { headers: { 'Cache-Control': 'no-store' } });
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
}
