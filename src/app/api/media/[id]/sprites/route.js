/* Stores and serves video hover-preview sprite sheets (5x5 grids at 2s intervals)
   and their time-to-grid index. Strictly enforces auth, Private Vault isolation,
   same-origin checks on writes, and bounded sheet sizes. */
import { NextResponse } from 'next/server';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { COOKIE } from '../../../../../core/auth';
import { dbConfigured, query } from '../../../../../server/db';
import { b2Configured, mediaReadUrl, putObjectFromFile } from '../../../../../server/b2';
import { buildSafeB2Key, shouldGenerateInBrowser, shouldRunWorkers } from '../../../../../core/mediaPolicy.mjs';
import { clearAccessCache, photoAccess } from '../../../../../server/library';
import { unauthorizedResponse, verifyServerSession } from '../../../../../server/sessions';
import { getSpritesEnabled } from '../../../../../server/spriteSetting';
import { isAdmin } from '../../../../../core/users';
import { probeRenderWorker } from '../../../../../server/renderProbe';
import { VAULT_COOKIE, verifyVaultToken } from '../../../../../server/vault';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_SHEETS = 12;
const MAX_SHEET_BYTES = 512 * 1024; // 512 KB per 5x5 JPEG sprite sheet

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

export async function GET(req, { params }) {
  const auth = await verifyServerSession(req.cookies.get(COOKIE)?.value);
  if (!auth) return unauthorizedResponse(req);
  if (!dbConfigured()) return NextResponse.json({ ready: false }, { status: 503 });

  const id = String(params?.id || '').slice(0, 80);
  if (!id) return NextResponse.json({ ready: false }, { status: 404 });

  const vaultUnlocked = Boolean(verifyVaultToken(req.cookies.get(VAULT_COOKIE)?.value, auth.userId, auth.sid));
  let row;
  try {
    row = await photoAccess(auth.userId, id, { vaultUnlocked });
  } catch {
    return NextResponse.json({ ready: false }, { status: 502 });
  }
  if (!row) return NextResponse.json({ ready: false }, { status: 404 });
  if (row === 'denied') return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  // `enabled` tells the player whether it may build sheets in the browser (the Video previews switch). Old sheets are always served.
  // Vaulted videos keep sprites strictly client-side in memory (never stored in shared server metadata)
  if (row.vault_owner) {
    return NextResponse.json(
      { ready: false, enabled: await getSpritesEnabled(), browserAllowed: shouldGenerateInBrowser(row.size) },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const meta = row.sprite_meta;
  const url = new URL(req.url);
  const sheetParam = url.searchParams.get('sheet');
  if (meta?.mode === 'poster') {
    if (sheetParam !== null) return new Response('Not found', { status: 404 });
    return NextResponse.json(
      { ready: true, mode: 'poster', reason: meta.reason || 'short' },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }
  if (!meta || !Array.isArray(meta.sheets) || !meta.sheets.length || !Array.isArray(meta.cues)) {
    const building = Boolean(globalThis.__nestSpriteBuilding?.has(id));
    // not cached: flipping the switch or rotating a video must take effect immediately
    return NextResponse.json(
      { ready: false, building, enabled: await getSpritesEnabled(), browserAllowed: shouldGenerateInBrowser(row.size) },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }
  if (sheetParam !== null) {
    const idx = parseInt(sheetParam, 10);
    if (!Number.isInteger(idx) || idx < 0 || idx >= meta.sheets.length) {
      return new Response('Not found', { status: 404 });
    }
    const sheet = meta.sheets[idx];
    if (sheet?.b2Key && b2Configured()) {
      const { url: sheetUrl } = mediaReadUrl({
        key: sheet.b2Key,
        accountId: sheet.b2Account || row.b2_account || 'b2_1',
        isVaulted: false,
        contentType: 'image/jpeg',
        expiresSec: 3600,
      });
      return new Response(null, { status: 302, headers: { Location: sheetUrl, 'Cache-Control': 'private, max-age=3600' } });
    }
    if (!shouldRunWorkers(process.env.APP_ROLE)) return new Response('Not found', { status: 404 });
    const msgId = Number(sheet?.msgId || 0);
    if (!msgId) return new Response('Not found', { status: 404 });
    const { getDocInfo, streamRange, telegramConfigured } = await import('../../../../../server/telegram');
    if (!telegramConfigured()) return new Response('Not found', { status: 404 });

    let info;
    try {
      info = await getDocInfo(msgId);
    } catch {
      return new Response('Sprite unavailable', { status: 502 });
    }
    if (!info || !info.size) return new Response('Not found', { status: 404 });

    const total = Number(info.size);
    const it = streamRange(msgId, 0, total - 1, { cacheable: true })[Symbol.asyncIterator]();
    const body = new ReadableStream({
      async pull(controller) {
        try {
          const { value, done } = await it.next();
          if (done) controller.close();
          else controller.enqueue(value);
        } catch (e) {
          controller.error(e);
        }
      },
      cancel() { it.return?.(); },
    });

    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': 'image/jpeg',
        'Content-Length': String(total),
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, max-age=31536000, immutable',
      },
    });
  }

  const publicSheets = meta.sheets.map((s, i) => ({
    index: i,
    cols: s.cols,
    rows: s.rows,
    width: s.width,
    height: s.height,
    count: s.count,
    startIdx: s.startIdx,
    endIdx: s.endIdx,
    url: `/api/media/${encodeURIComponent(id)}/sprites?sheet=${i}${s.msgId ? `&m=${encodeURIComponent(s.msgId)}` : ''}`,
  }));

  return NextResponse.json(
    {
      ready: true,
      index: {
        version: meta.version || 1,
        interval: meta.interval,
        cols: meta.cols,
        rows: meta.rows,
        perSheet: meta.perSheet,
        tileW: meta.tileW,
        tileH: meta.tileH,
        duration: meta.duration,
        frameCount: meta.frameCount,
        sheets: publicSheets,
        cues: meta.cues,
      },
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function POST(req, { params }) {
  if (!isSameOrigin(req)) return NextResponse.json({ error: 'Invalid origin' }, { status: 403 });

  const auth = await verifyServerSession(req.cookies.get(COOKIE)?.value);
  if (!auth) return unauthorizedResponse(req);
  if (!dbConfigured()) return NextResponse.json({ saved: false }, { status: 503 });

  const id = String(params?.id || '').slice(0, 80);
  if (!id) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const vaultUnlocked = Boolean(verifyVaultToken(req.cookies.get(VAULT_COOKIE)?.value, auth.userId, auth.sid));
  const row = await photoAccess(auth.userId, id, { vaultUnlocked }).catch(() => null);
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (row === 'denied' || row.vault_owner || row.kind !== 'video') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // Switch is OFF: nothing is saved (a browser that started before it was turned off must not store its sheets)
  if (!(await getSpritesEnabled())) return NextResponse.json({ saved: false, reason: 'disabled' });

  // Rule: when Render is ON, previews & sprites for videos <= 500 MB run on Render.
  // When Render is OFF, admin's browser may upload the exact same 5x5 sprite sheets; > 500 MB is always allowed.
  if (!shouldGenerateInBrowser(row.size)) {
    const rw = isAdmin(auth.userId) ? await probeRenderWorker() : null;
    if (!rw || rw.online) {
      return NextResponse.json({ saved: false, reason: 'server-handles-under-500mb' }, { status: 403 });
    }
  }

  // Already persisted or neither storage configured
  if (row.sprite_meta?.mode === 'poster' || row.sprite_meta?.sheets?.length) return NextResponse.json({ saved: true, cached: true });
  const tgApi = shouldRunWorkers(process.env.APP_ROLE) ? await import('../../../../../server/telegram') : null;
  const tgOn = Boolean(tgApi?.telegramConfigured?.());
  if (!tgOn && !b2Configured()) return NextResponse.json({ saved: false, reason: 'local-only' });

  let fd;
  try {
    fd = await req.formData();
  } catch {
    return NextResponse.json({ error: 'Bad form data' }, { status: 400 });
  }

  let meta;
  try {
    meta = JSON.parse(String(fd.get('meta') || ''));
  } catch {
    return NextResponse.json({ error: 'Invalid sprite metadata' }, { status: 400 });
  }

  if (!meta || !Array.isArray(meta.sheets) || !Array.isArray(meta.cues) || meta.sheets.length === 0 || meta.sheets.length > MAX_SHEETS) {
    return NextResponse.json({ error: 'Invalid sprite layout' }, { status: 400 });
  }

  const savedSheets = [];
  const tmpFiles = [];
  try {
    for (let i = 0; i < meta.sheets.length; i += 1) {
      const file = fd.get(`sheet_${i}`);
      if (!file || typeof file.arrayBuffer !== 'function') {
        return NextResponse.json({ error: `Missing sprite sheet ${i}` }, { status: 400 });
      }
      const buf = Buffer.from(await file.arrayBuffer());
      if (!buf.length || buf.length > MAX_SHEET_BYTES) {
        return NextResponse.json({ error: `Invalid sprite sheet size (${i})` }, { status: 400 });
      }
      // Verify JPEG magic header (FF D8 FF)
      if (buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) {
        return NextResponse.json({ error: 'Sprite sheets must be JPEG images' }, { status: 400 });
      }
      const tmpPath = path.join(os.tmpdir(), `nest_spr_${crypto.randomBytes(8).toString('hex')}.jpg`);
      tmpFiles.push(tmpPath);
      await fs.promises.writeFile(tmpPath, buf);
      const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
      let msgId = 0;
      let b2Key = null;
      if (tgOn) {
        msgId = Number(await tgApi.uploadFromDisk({
          path: tmpPath,
          name: `nest-sprite-${safeId}-${i}.jpg`,
          size: buf.length,
          uploadId: null,
          video: null,
        }));
      }
      const accId = row.b2_account || 'b2_1';
      if (b2Configured()) {
        b2Key = buildSafeB2Key({ scope: 'sprites', owner: row.owner || 'u', id: `${safeId}_s${i}`, name: `sheet_${i}.jpg` });
        await putObjectFromFile({ key: b2Key, accountId: accId, filePath: tmpPath, contentType: 'image/jpeg', cacheControl: 'public, max-age=31536000, immutable' });
      }
      const s = meta.sheets[i];
      savedSheets.push({
        index: i,
        cols: Math.min(10, Math.max(1, Number(s.cols) || 5)),
        rows: Math.min(10, Math.max(1, Number(s.rows) || 5)),
        width: Math.min(2000, Math.max(1, Number(s.width) || 800)),
        height: Math.min(2000, Math.max(1, Number(s.height) || 450)),
        count: Math.min(100, Math.max(1, Number(s.count) || 25)),
        startIdx: Math.max(0, Number(s.startIdx) || 0),
        endIdx: Math.max(0, Number(s.endIdx) || 0),
        msgId,
        ...(b2Key ? { b2Key, b2Account: accId } : {}),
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

    const b2SpriteKeys = savedSheets.map((s) => s.b2Key).filter(Boolean);
    await query('update photos set sprite_meta = $2::jsonb, b2_sprite_keys = $3::jsonb, sprite_auto = false, sprite_error = null, sprite_tries = 0 where id = $1', [id, JSON.stringify(sanitizedMeta), JSON.stringify(b2SpriteKeys)]);
    clearAccessCache();
    return NextResponse.json({ saved: true, sheets: savedSheets.length });
  } catch (e) {
    console.error('[sprites] save failed:', e?.message || e);
    return NextResponse.json({ saved: false }, { status: 502 });
  } finally {
    for (const f of tmpFiles) fs.unlink(f, () => {});
  }
}
