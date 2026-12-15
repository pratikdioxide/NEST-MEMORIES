/* Accepts a PC-browser-generated sharp (960 px) JPEG thumbnail for a large (> 500 MB) video.
   Admin only, same-origin checked, JPEG magic bytes and 2 MB cap enforced, vault videos excluded. */
import { NextResponse } from 'next/server';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { dbConfigured, query } from '../../../../../server/db';
import { bumpVersion, clearAccessCache } from '../../../../../server/library';
import { requireApiUser, unauthorizedResponse } from '../../../../../server/sessions';
import { telegramConfigured, uploadFromDisk } from '../../../../../server/telegram';
import { THUMB_VERSION } from '../../../../../server/thumbBuild.mjs';
import { USERS } from '../../../../../core/users';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_THUMB_BYTES = 2 * 1024 * 1024; // 2 MB cap matching thumbBuild.mjs

function isSameOrigin(req) {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  const host = (req.headers.get('x-forwarded-host') || req.headers.get('host') || '').toLowerCase();
  if (!host) return false;
  try { return new URL(origin).host.toLowerCase() === host; } catch { return false; }
}

export async function POST(req, { params }) {
  if (!isSameOrigin(req)) return NextResponse.json({ error: 'Invalid origin.' }, { status: 403 });

  const me = await requireApiUser(req);
  if (!me) return unauthorizedResponse(req);
  if (USERS[me]?.role !== 'admin') {
    return NextResponse.json({ error: 'Only the admin can do this.' }, { status: 403 });
  }
  if (!dbConfigured()) return NextResponse.json({ error: 'Database not configured.' }, { status: 503 });
  if (!telegramConfigured()) return NextResponse.json({ error: 'Storage is not configured.' }, { status: 503 });

  const id = String(params?.id || '').slice(0, 80);
  if (!id) return NextResponse.json({ error: 'Not found.' }, { status: 404 });

  const { rows } = await query(
    "select id, kind, vault_owner, deleted_at from photos where id = $1 limit 1",
    [id]
  );
  const row = rows[0];
  if (!row || row.deleted_at) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  if (row.vault_owner || row.kind !== 'video') {
    return NextResponse.json({ error: 'Forbidden.' }, { status: 403 });
  }

  let fd;
  try {
    fd = await req.formData();
  } catch {
    return NextResponse.json({ error: 'Bad form data.' }, { status: 400 });
  }

  const file = fd.get('thumb');
  if (!file || typeof file.arrayBuffer !== 'function') {
    return NextResponse.json({ error: 'Missing thumbnail file.' }, { status: 400 });
  }

  const buf = Buffer.from(await file.arrayBuffer());
  if (buf.length < 100 || buf.length > MAX_THUMB_BYTES) {
    return NextResponse.json({ error: 'Invalid thumbnail size.' }, { status: 400 });
  }
  // Verify JPEG magic header (FF D8 FF)
  if (buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) {
    return NextResponse.json({ error: 'Thumbnail must be a JPEG image.' }, { status: 400 });
  }

  const tmpPath = path.join(os.tmpdir(), `nest_thb_pc_${crypto.randomBytes(8).toString('hex')}.jpg`);
  try {
    await fs.promises.writeFile(tmpPath, buf);
    const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
    const msgId = await uploadFromDisk({
      path: tmpPath,
      name: `nest-thumb-${safeId}.jpg`,
      size: buf.length,
      uploadId: null,
      video: null,
    });
    const editedV = Date.now();
    await query(
      `update photos
       set thumb_msg_id = $2, edited_v = $3, thumb_ver = ${THUMB_VERSION}, thumb_error = null, thumb_tries = 0
       where id = $1 and kind = 'video' and deleted_at is null and vault_owner is null`,
      [id, Number(msgId), editedV]
    );
    clearAccessCache();
    bumpVersion().catch(() => {});
    return NextResponse.json({ saved: true, thumbMsgId: Number(msgId), editedV });
  } catch (e) {
    console.error('[thumb] browser save failed:', e?.message || e);
    return NextResponse.json({ error: 'Could not save thumbnail.' }, { status: 502 });
  } finally {
    fs.unlink(tmpPath, () => {});
  }
}
