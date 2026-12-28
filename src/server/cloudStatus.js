/* Lightweight, fault-tolerant cloud backup & sync status reader for web & worker runtimes.
   Intentionally avoids importing heavy worker-only modules (telegram/GramJS, ffmpeg-static, spriteWorker, thumbWorker)
   so Vercel serverless functions stay lean and never crash or stall on status checks. */
import { hasRemoteDb, query } from './db';
import { b2Configured, b2PublicStatus } from './b2';
import { backupDbStatus } from './dbBackup';
import { hasRenderUrlEnv, hasWorkerSecretEnv } from './renderProbe';
import { SERVER_MEDIA_MAX_BYTES } from '../core/mediaPolicy.mjs';

const MAX_TRIES = 3;

export function telegramEnvConfigured() {
  const apiId = parseInt(String(process.env.TELEGRAM_API_ID || '').trim(), 10);
  const apiHash = String(process.env.TELEGRAM_API_HASH || '').trim();
  const session = String(process.env.TELEGRAM_SESSION || '').trim();
  const chatId = String(process.env.TELEGRAM_CHAT_ID || '').trim().replace(/^-100/, '');
  return Boolean(apiId && apiHash && session && chatId);
}

export async function getB2UsageByAccount() {
  const { rows } = await query(
    `select coalesce(nullif(b2_account, ''), 'b2_1') as acc, coalesce(sum(size), 0)::bigint as bytes
     from photos
     where b2_key is not null and deleted_at is null
     group by 1`
  );
  const out = {};
  for (const r of rows) out[r.acc] = Number(r.bytes) || 0;
  return out;
}

export async function getCloudOverview() {
  let usageByAccount = {};
  let counts = {
    total: 0,
    inB2: 0,
    inTelegram: 0,
    pendingToTelegram: 0,
    pendingToB2: 0,
    failed: 0,
  };
  let previews = {
    b2Total: 0,
    b2Done: 0,
    b2Waiting: 0,
    needsThumb: 0,
    needsSprites: 0,
  };
  let dbError = null;

  try {
    const [countsRes, usageRes] = await Promise.all([
      query(
        `select
           count(*)::int as total,
           count(*) filter (where b2_key is not null)::int as in_b2,
           count(*) filter (where tg_msg_id > 0)::int as in_tg,
           count(*) filter (where b2_key is not null and (tg_msg_id <= 0 or tg_sync_status = 'pending'))::int as pending_to_tg,
           count(*) filter (where tg_msg_id > 0 and (b2_key is null or b2_sync_status = 'pending'))::int as pending_to_b2,
           count(*) filter (where coalesce(sync_tries, 0) >= $1)::int as failed,
           count(*) filter (where vault_owner is null and b2_key is not null)::int as b2_pub_total,
           count(*) filter (where vault_owner is null and b2_key is not null and b2_thumb_key is not null and (kind != 'video' or sprite_meta is not null))::int as b2_pub_done,
           count(*) filter (where vault_owner is null and b2_key is not null and b2_thumb_key is null)::int as b2_needs_thumb,
           count(*) filter (where vault_owner is null and b2_key is not null and kind = 'video' and sprite_meta is null)::int as b2_needs_sprites
         from photos
         where deleted_at is null`,
        [MAX_TRIES]
      ),
      getB2UsageByAccount(),
    ]);
    const s = countsRes.rows[0] || {};
    counts = {
      total: s.total || 0,
      inB2: s.in_b2 || 0,
      inTelegram: s.in_tg || 0,
      pendingToTelegram: s.pending_to_tg || 0,
      pendingToB2: s.pending_to_b2 || 0,
      failed: s.failed || 0,
    };
    const b2Total = s.b2_pub_total || 0;
    const b2Done = s.b2_pub_done || 0;
    previews = {
      b2Total,
      b2Done,
      b2Waiting: Math.max(0, b2Total - b2Done),
      needsThumb: s.b2_needs_thumb || 0,
      needsSprites: s.b2_needs_sprites || 0,
    };
    usageByAccount = usageRes;
  } catch (e) {
    dbError = String(e?.message || e || 'Database query failed').slice(0, 180);
    console.error('[cloudStatus] DB stats failed:', dbError);
  }

  const syncSt = globalThis.__nestB2Sync || null;
  const thumbSt = globalThis.__nestThumbs || null;
  const spriteSt = globalThis.__nestSprites || null;
  const facesSt = globalThis.__nestFaces || null;
  const workerJobs = {
    sync: syncSt?.busy && syncSt.current ? { ...syncSt.current } : null,
    thumb: thumbSt?.busy && thumbSt.current ? { ...thumbSt.current } : null,
    sprite: spriteSt?.busy && spriteSt.current ? { ...spriteSt.current } : null,
    faces: facesSt?.busy && facesSt.current ? { ...facesSt.current } : null,
  };
  const backupDb = await backupDbStatus();
  return {
    b2: b2PublicStatus(usageByAccount),
    b2Configured: b2Configured(),
    telegramConfigured: telegramEnvConfigured(),
    hasRenderUrl: hasRenderUrlEnv(),
    hasWorkerSecret: hasWorkerSecretEnv(),
    hasPrimaryDb: hasRemoteDb(),
    busy: Boolean(workerJobs.sync || workerJobs.thumb || workerJobs.sprite || workerJobs.faces),
    current: workerJobs.sync || workerJobs.thumb || workerJobs.sprite || workerJobs.faces || null,
    workerJobs,
    previews,
    lastError: syncSt?.lastError || null,
    dbError,
    maxServerMb: Math.round(SERVER_MEDIA_MAX_BYTES / 1048576),
    counts,
    backupDb,
  };
}
