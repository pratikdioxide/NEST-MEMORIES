/* Rotates an existing video by 90°, 180°, or 270° clockwise on the server using ffmpeg,
   rebuilds its rotated poster thumbnail, uploads the new rotated files to Telegram,
   updates the database row (and resets stale sprite sheets), and returns the updated metadata. */
import { NextResponse } from 'next/server';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { dbConfigured, query } from '../../../../../server/db';
import { bumpVersion } from '../../../../../server/library';
import { requireApiUser, unauthorizedResponse } from '../../../../../server/sessions';
import { getDocInfo, streamRange, telegramConfigured, uploadFromDisk } from '../../../../../server/telegram';
import { normalizeRotateDegrees, rotateVideoFile } from '../../../../../server/videoRotate.mjs';
import { THUMB_VERSION } from '../../../../../server/thumbBuild.mjs';
import { SPRITE_MAX_BYTES, wakeSpriteWorkerForNew } from '../../../../../server/spriteWorker';
import { USERS } from '../../../../../core/users';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 600;

const ROTATE_MAX_BYTES = Number(process.env.ROTATE_MAX_MB || process.env.SPRITE_MAX_MB || 500) * 1024 * 1024;
const ACTIVE = (globalThis.__nestVideoRotateActive = globalThis.__nestVideoRotateActive || new Set());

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

export async function POST(req, { params }) {
  if (!isSameOrigin(req)) return NextResponse.json({ error: 'Invalid origin.' }, { status: 403 });

  const me = await requireApiUser(req);
  if (!me) return unauthorizedResponse(req);
  if (!dbConfigured()) return NextResponse.json({ error: 'Database not configured.' }, { status: 503 });
  if (!telegramConfigured()) return NextResponse.json({ error: 'Storage is not configured.' }, { status: 503 });

  const id = String(params?.id || '').slice(0, 80);
  if (!id) return NextResponse.json({ error: 'Not found.' }, { status: 404 });

  let body;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 }); }
  const degrees = normalizeRotateDegrees(body?.degrees);
  if (!degrees) return NextResponse.json({ error: 'Pick a rotation (90°, 180°, or 270°).' }, { status: 400 });

  const { rows } = await query(
    `select id, kind, mime, name, size, w, h, duration, tg_msg_id, thumb_msg_id, owner, vault_owner, deleted_at
     from photos where id = $1 limit 1`,
    [id]
  );
  const row = rows[0];
  if (!row || row.deleted_at) return NextResponse.json({ error: 'Video not found.' }, { status: 404 });
  if (row.vault_owner || row.kind !== 'video') {
    return NextResponse.json({ error: 'Only library videos can be rotated here.' }, { status: 403 });
  }

  const admin = USERS[me]?.role === 'admin';
  if (!admin && row.owner !== me) {
    return NextResponse.json({ error: 'You can only rotate your own videos.' }, { status: 403 });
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

    const newTgMsgId = await uploadFromDisk({
      path: rotated.outputPath,
      name: rotated.name,
      size: rotated.size,
      uploadId: null,
      video: { w: rotated.w, h: rotated.h, duration: rotated.duration },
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
    }

    const ev = Date.now();
    const autoSprite = rotated.size <= SPRITE_MAX_BYTES;
    await query(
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
       where id = $1 and kind = 'video' and deleted_at is null and vault_owner is null`,
      [
        id,
        Number(newTgMsgId),
        newThumbMsgId ? Number(newThumbMsgId) : null,
        rotated.size,
        Math.max(1, Math.round(rotated.w || 1)),
        Math.max(1, Math.round(rotated.h || 1)),
        rotated.duration > 0 ? rotated.duration : null,
        rotated.mime,
        rotated.name,
        ev,
        autoSprite,
      ]
    );

    bumpVersion().catch(() => {});
    if (autoSprite) wakeSpriteWorkerForNew();

    return NextResponse.json({
      ok: true,
      id,
      tgMsgId: Number(newTgMsgId),
      thumbMsgId: newThumbMsgId ? Number(newThumbMsgId) : (Number(row.thumb_msg_id) || null),
      size: rotated.size,
      w: Math.max(1, Math.round(rotated.w || 1)),
      h: Math.max(1, Math.round(rotated.h || 1)),
      duration: rotated.duration || Number(row.duration) || 0,
      mime: rotated.mime,
      name: rotated.name,
      ev,
      method: rotated.method,
    });
  } catch (e) {
    console.error('[videoRotate] failed:', e?.message || e);
    return NextResponse.json({ error: 'Could not rotate this video. Try again.' }, { status: 500 });
  } finally {
    ACTIVE.delete(id);
    fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
