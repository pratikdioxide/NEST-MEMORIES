/* Rotates an existing video by 90°, 180°, or 270° clockwise on the server using ffmpeg,
   rebuilds its rotated poster thumbnail, uploads the new rotated files to Telegram,
   updates the database row, clears server caches immediately, and rebuilds the rotated
   sprite sheet in the background from the local rotated file (zero re-download). */
import { NextResponse } from 'next/server';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { dbConfigured, query } from '../../../../../server/db';
import { bumpVersion, clearAccessCache } from '../../../../../server/library';
import { unauthorizedResponse, verifyServerSession } from '../../../../../server/sessions';
import { VAULT_COOKIE, verifyVaultToken } from '../../../../../server/vault';
import { getDocInfo, ignoreMessages, streamRange, telegramConfigured, uploadFromDisk } from '../../../../../server/telegram';
import { normalizeRotateDegrees, rotateVideoFile } from '../../../../../server/videoRotate.mjs';
import { buildSheets } from '../../../../../server/spriteBuild.mjs';
import { THUMB_VERSION } from '../../../../../server/thumbBuild.mjs';
import { getSpritesEnabled } from '../../../../../server/spriteSetting';
import { SPRITE_MAX_BYTES, wakeSpriteWorkerForNew } from '../../../../../server/spriteWorker';
import { COOKIE } from '../../../../../core/auth';
import { USERS } from '../../../../../core/users';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const ROTATE_MAX_BYTES = Number(process.env.ROTATE_MAX_MB || process.env.SPRITE_MAX_MB || 500) * 1024 * 1024;
const ACTIVE = (globalThis.__nestVideoRotateActive = globalThis.__nestVideoRotateActive || new Set());
const SPRITE_BUILDING = (globalThis.__nestSpriteBuilding = globalThis.__nestSpriteBuilding || new Set());

function isSameOrigin(req) {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  const host = (req.headers.get('x-forwarded-host') || req.headers.get('host') || '').toLowerCase();
  if (!host) return false;
  try { return new URL(origin).host.toLowerCase() === host; } catch { return false; }
}

async function downloadToDisk(msgId, dest, total) {
  const out = fs.createWriteStream(dest);
  let written = 0;
  try {
    for await (const buf of streamRange(msgId, 0, total - 1, { cacheable: false })) {
      if (!out.write(buf)) await new Promise((r) => out.once('drain', r));
      written += buf.length;
    }
  } finally {
    await new Promise((r) => out.end(r));
  }
  if (written < total) throw new Error('download-incomplete');
}

/* Rebuilds the rotated video's hover sprite sheet immediately in the background using the
   rotated file already on local temp disk (zero Telegram re-download, zero delay on Save). */
async function rebuildRotatedSpritesInBackground({ id, ev, bin, filePath, dir, duration, w, h }) {
  SPRITE_BUILDING.add(id);
  try {
    const built = await buildSheets({ bin, file: filePath, dir, duration, w, h });
    fs.unlink(filePath, () => {});

    if (built.mode === 'poster') {
      const posterMeta = { version: 1, mode: 'poster', reason: built.reason || 'short', duration: built.duration || duration };
      await query(
        'update photos set sprite_meta = $3::jsonb, sprite_auto = false, sprite_error = null, sprite_tries = 0 where id = $1 and edited_v = $2',
        [id, ev, JSON.stringify(posterMeta)]
      );
      clearAccessCache();
      return;
    }

    const { index, files } = built;
    const safeId = String(id).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
    const sheets = [];
    for (let i = 0; i < files.length; i += 1) {
      const size = (await fs.promises.stat(files[i])).size;
      const msgId = await uploadFromDisk({
        path: files[i],
        name: `nest-sprite-${safeId}-${i}.jpg`,
        size,
        uploadId: null,
        video: null,
      });
      const s = index.sheets[i];
      sheets.push({
        index: i,
        cols: s.cols,
        rows: s.rows,
        width: s.width,
        height: s.height,
        count: s.count,
        startIdx: s.startIdx,
        endIdx: s.endIdx,
        msgId: Number(msgId),
      });
    }

    const meta = {
      version: 1,
      interval: index.interval,
      cols: index.cols,
      rows: index.rows,
      perSheet: index.perSheet,
      tileW: index.tileW,
      tileH: index.tileH,
      duration: index.duration,
      frameCount: index.frameCount,
      sheets,
      cues: index.cues.map((c, i) => ({
        index: i,
        start: c.start,
        end: c.end,
        sheet: c.sheet,
        col: c.col,
        row: c.row,
        x: c.x,
        y: c.y,
      })),
    };

    await query(
      'update photos set sprite_meta = $3::jsonb, sprite_auto = false, sprite_error = null, sprite_tries = 0 where id = $1 and edited_v = $2',
      [id, ev, JSON.stringify(meta)]
    );
    clearAccessCache();
    console.log(`[videoRotate] rebuilt rotated sprites for ${id} (${sheets.length} sheet${sheets.length === 1 ? '' : 's'})`);
  } catch (e) {
    console.warn('[videoRotate] background sprite rebuild failed, falling back to worker:', e?.message || e);
    wakeSpriteWorkerForNew();
  } finally {
    SPRITE_BUILDING.delete(id);
    fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function POST(req, { params }) {
  if (!isSameOrigin(req)) return NextResponse.json({ error: 'Invalid origin.' }, { status: 403 });

  const auth = await verifyServerSession(req.cookies.get(COOKIE)?.value);
  if (!auth) return unauthorizedResponse(req);
  const me = auth.userId;
  if (!dbConfigured()) return NextResponse.json({ error: 'Database not configured.' }, { status: 503 });
  if (!telegramConfigured()) return NextResponse.json({ error: 'Storage is not configured.' }, { status: 503 });

  const id = String(params?.id || '').slice(0, 80);
  if (!id) return NextResponse.json({ error: 'Not found.' }, { status: 404 });

  let body;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 }); }
  const degrees = normalizeRotateDegrees(body?.degrees);
  if (!degrees) return NextResponse.json({ error: 'Pick a rotation (90°, 180°, or 270°).' }, { status: 400 });

  const { rows } = await query(
    `select id, kind, mime, name, size, w, h, duration, tg_msg_id, thumb_msg_id, sprite_meta, owner, vault_owner, deleted_at
     from photos where id = $1 limit 1`,
    [id]
  );
  const row = rows[0];
  if (!row || row.deleted_at) return NextResponse.json({ error: 'Video not found.' }, { status: 404 });
  if (row.kind !== 'video') {
    return NextResponse.json({ error: 'Only videos can be rotated here.' }, { status: 403 });
  }

  if (row.vault_owner) {
    const vaultToken = verifyVaultToken(req.cookies.get(VAULT_COOKIE)?.value, auth.userId, auth.sid);
    if (!vaultToken || row.vault_owner !== me) {
      return NextResponse.json({ error: 'Unlock your Private Vault to rotate this video.' }, { status: 403 });
    }
  } else {
    const admin = USERS[me]?.role === 'admin';
    if (!admin && row.owner !== me) {
      return NextResponse.json({ error: 'You can only rotate your own videos.' }, { status: 403 });
    }
  }

  if (ACTIVE.has(id)) {
    return NextResponse.json({ error: 'This video is already being rotated.' }, { status: 409 });
  }

  const msgId = Number(row.tg_msg_id);
  if (!msgId) return NextResponse.json({ error: 'Video file missing.' }, { status: 404 });

  const maxMb = Math.round(ROTATE_MAX_BYTES / (1024 * 1024));
  if (Number(row.size) > ROTATE_MAX_BYTES) {
    return NextResponse.json({ error: `Videos larger than ${maxMb} MB cannot be rotated on the server.` }, { status: 413 });
  }

  ACTIVE.add(id);
  const dir = path.join(os.tmpdir(), `nest_vrot_${crypto.randomBytes(6).toString('hex')}`);
  let handOffDirToSpriteJob = false;

  try {
    const bin = (await import('ffmpeg-static')).default;
    if (!bin) return NextResponse.json({ error: 'Video tool is unavailable on this server.' }, { status: 503 });

    const info = await getDocInfo(msgId);
    if (!info?.size) return NextResponse.json({ error: 'Video could not be found in storage.' }, { status: 404 });
    const total = Number(info.size);
    if (total > ROTATE_MAX_BYTES) {
      return NextResponse.json({ error: `Videos larger than ${maxMb} MB cannot be rotated on the server.` }, { status: 413 });
    }

    await fs.promises.mkdir(dir, { recursive: true });
    const ext = path.extname(String(row.name || '')).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 10) || '.mp4';
    const inputPath = path.join(dir, `in${ext}`);
    await downloadToDisk(msgId, inputPath, total);

    const rotated = await rotateVideoFile({
      bin,
      inputPath,
      dir,
      deltaCw: degrees,
      mime: row.mime || info.mime || 'video/mp4',
      name: row.name || 'video.mp4',
      durationHint: Number(row.duration) || 0,
    });

    // Free input copy immediately before uploading to keep temp disk usage low
    fs.unlink(inputPath, () => {});

    const finalW = Math.max(1, Math.round(rotated.w || 1));
    const finalH = Math.max(1, Math.round(rotated.h || 1));
    const finalDuration = rotated.duration || Number(row.duration) || 0;

    const newTgMsgId = await uploadFromDisk({
      path: rotated.outputPath,
      name: rotated.name,
      size: rotated.size,
      uploadId: null,
      video: { w: finalW, h: finalH, duration: finalDuration },
    });

    let newThumbMsgId = null;
    if (rotated.thumbPath && fs.existsSync(rotated.thumbPath)) {
      const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
      newThumbMsgId = await uploadFromDisk({
        path: rotated.thumbPath,
        name: `nest-thumb-${safeId}.jpg`,
        size: fs.statSync(rotated.thumbPath).size,
        uploadId: null,
        video: null,
      });
      fs.unlink(rotated.thumbPath, () => {});
    }

    const ev = Date.now();
    const hadSprites = Boolean(row.sprite_meta);
    const spritesEnabled = await getSpritesEnabled().catch(() => false);
    const autoSprite = rotated.size <= SPRITE_MAX_BYTES;
    const shouldRebuildSpritesNow = autoSprite && (spritesEnabled || hadSprites);

    const upd = await query(
      `update photos
       set tg_msg_id = $2,
           thumb_msg_id = coalesce($3, thumb_msg_id),
           thumb_ver = case when $3 is not null then ${THUMB_VERSION} else thumb_ver end,
           thumb_error = null,
           thumb_tries = 0,
           size = $4,
           w = $5,
           h = $6,
           duration = coalesce($7, duration),
           mime = $8,
           name = $9,
           edited_v = $10,
           sprite_meta = null,
           sprite_tries = 0,
           sprite_error = null,
           sprite_auto = $11
       where id = $1 and kind = 'video' and deleted_at is null and (vault_owner is null or vault_owner = $12)`,
      [
        id,
        Number(newTgMsgId),
        newThumbMsgId ? Number(newThumbMsgId) : null,
        rotated.size,
        finalW,
        finalH,
        finalDuration > 0 ? finalDuration : null,
        rotated.mime,
        rotated.name,
        ev,
        autoSprite,
        me,
      ]
    );
    if (!upd.rowCount) {
      return NextResponse.json({ error: 'Video could not be updated.' }, { status: 404 });
    }

    // CRITICAL: clear server photoAccess cache BEFORE returning so the browser immediately fetches the new rotated video & thumbnail
    clearAccessCache();
    ignoreMessages([msgId, row.thumb_msg_id ? Number(row.thumb_msg_id) : 0]);
    if (!row.vault_owner) await bumpVersion().catch(() => {});

    if (shouldRebuildSpritesNow) {
      handOffDirToSpriteJob = true;
      rebuildRotatedSpritesInBackground({
        id,
        ev,
        bin,
        filePath: rotated.outputPath,
        dir,
        duration: finalDuration,
        w: finalW,
        h: finalH,
      }).catch(() => {});
    } else if (autoSprite) {
      wakeSpriteWorkerForNew();
    }

    return NextResponse.json({
      ok: true,
      id,
      tgMsgId: Number(newTgMsgId),
      thumbMsgId: newThumbMsgId ? Number(newThumbMsgId) : (Number(row.thumb_msg_id) || null),
      size: rotated.size,
      w: finalW,
      h: finalH,
      duration: finalDuration,
      mime: rotated.mime,
      name: rotated.name,
      ev,
      method: rotated.method,
      spritesRebuilding: shouldRebuildSpritesNow,
    });
  } catch (e) {
    console.error('[videoRotate] failed:', e?.message || e);
    return NextResponse.json({ error: 'Could not rotate this video. Try again.' }, { status: 500 });
  } finally {
    ACTIVE.delete(id);
    if (!handOffDirToSpriteJob) {
      fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
