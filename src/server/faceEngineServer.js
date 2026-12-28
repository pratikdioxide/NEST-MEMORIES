/* Server-side face detection engine using @vladmandic/face-api (WASM/CPU backend, zero native C++ build)
   + ffmpeg-static image decoding into raw RGB24 PPM.
   Uses the exact same public/models files and faceMath.mjs encoding/grouping as the browser engine,
   so server and browser detections are 100% interchangeable. */
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { createRequire } from 'module';
import { dbConfigured, query, tx } from './db.js';
import { b2Configured, getObjectToFile } from './b2.js';
import { USERS } from '../core/users.js';
import { bestPerson, decodeEmb, encodeEmb, membersOf, nearScore, tidyPairs } from '../core/faceMath.mjs';

const MAX_SIDE = 800;
const MIN_SCORE = 0.6;
const MIN_FACE_PX = 24;
const IGN_MATCH = 0.4;

const g = globalThis;
const ENGINE_STATE = (g.__nestFaceEngineServer = g.__nestFaceEngineServer || {
  promise: null,
  ready: false,
  backend: null,
  lastError: null,
});

/**
 * Pure-JS parser for binary PPM (P6) images emitted by ffmpeg.
 * Skips optional comment lines starting with '#'.
 */
export function parsePpm(buf) {
  if (!buf || buf.length < 11) throw new Error('Invalid PPM buffer');
  const tokens = [];
  let i = 0;
  while (i < buf.length && tokens.length < 4) {
    // Skip whitespace
    while (i < buf.length && (buf[i] === 0x20 || buf[i] === 0x09 || buf[i] === 0x0a || buf[i] === 0x0d)) i += 1;
    // Skip comments
    if (buf[i] === 0x23) {
      while (i < buf.length && buf[i] !== 0x0a) i += 1;
      continue;
    }
    const start = i;
    while (i < buf.length && buf[i] > 0x20 && buf[i] !== 0x23) i += 1;
    if (i > start) tokens.push(buf.subarray(start, i).toString('ascii'));
  }
  if (tokens[0] !== 'P6') throw new Error(`Unsupported PPM magic: ${tokens[0]}`);
  const width = Number(tokens[1]);
  const height = Number(tokens[2]);
  const maxVal = Number(tokens[3]);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || maxVal !== 255) {
    throw new Error('Invalid PPM dimensions');
  }
  // Exactly one whitespace byte separates header from binary pixel data
  const pixelStart = i + 1;
  const expected = width * height * 3;
  if (buf.length < pixelStart + expected) {
    throw new Error('Truncated PPM pixel data');
  }
  return {
    width,
    height,
    rgb: new Uint8Array(buf.buffer, buf.byteOffset + pixelStart, expected),
  };
}

function decodeImageToPpm(bin, inputPath, outputPath) {
  return new Promise((resolve, reject) => {
    const args = [
      '-hide_banner',
      '-loglevel', 'error',
      '-y',
      '-i', inputPath,
      '-frames:v', '1',
      '-vf', `scale='min(${MAX_SIDE},iw)':'min(${MAX_SIDE},ih)':force_original_aspect_ratio=decrease`,
      '-f', 'image2',
      '-vcodec', 'ppm',
      outputPath,
    ];
    const p = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let errText = '';
    const timer = setTimeout(() => {
      try { p.kill('SIGKILL'); } catch {}
      reject(new Error('ffmpeg-decode-timeout'));
    }, 25000);
    timer.unref?.();
    p.stderr.on('data', (chunk) => {
      if (errText.length < 400) errText += chunk.toString('utf8');
    });
    p.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(errText.trim() || `ffmpeg exited ${code}`));
    });
  });
}

export async function loadServerFaceEngine() {
  if (ENGINE_STATE.promise) return ENGINE_STATE.promise;
  ENGINE_STATE.promise = (async () => {
    const req = createRequire(import.meta.url);
    const tf = req('@tensorflow/tfjs');
    const wasm = req('@tensorflow/tfjs-backend-wasm');
    const faceapi = req('@vladmandic/face-api/dist/face-api.node-wasm.js');

    const wasmDir = path.join(process.cwd(), 'node_modules', '@tensorflow', 'tfjs-backend-wasm', 'dist');
    if (fs.existsSync(wasmDir)) {
      wasm.setWasmPaths(`${wasmDir}${path.sep}`);
    }

    let backendOk = false;
    try {
      backendOk = await tf.setBackend('wasm');
    } catch {
      backendOk = false;
    }
    if (!backendOk) {
      await tf.setBackend('cpu');
    }
    await tf.ready();

    const modelDir = path.join(process.cwd(), 'public', 'models');
    if (!fs.existsSync(path.join(modelDir, 'ssd_mobilenetv1_model-weights_manifest.json'))) {
      throw new Error('Face detection model files missing in public/models');
    }

    await Promise.all([
      faceapi.nets.ssdMobilenetv1.loadFromDisk(modelDir),
      faceapi.nets.faceLandmark68Net.loadFromDisk(modelDir),
      faceapi.nets.faceRecognitionNet.loadFromDisk(modelDir),
    ]);

    ENGINE_STATE.ready = true;
    ENGINE_STATE.backend = tf.getBackend();
    ENGINE_STATE.lastError = null;
    return { faceapi, tf };
  })().catch((err) => {
    ENGINE_STATE.promise = null;
    ENGINE_STATE.ready = false;
    ENGINE_STATE.lastError = String(err?.message || err).slice(0, 200);
    throw err;
  });
  return ENGINE_STATE.promise;
}

export async function detectFacesFromFile(inputPath) {
  const bin = (await import('ffmpeg-static')).default;
  if (!bin) throw new Error('ffmpeg-static binary missing on server');
  const ppmPath = path.join(os.tmpdir(), `nest_fppm_${crypto.randomBytes(6).toString('hex')}.ppm`);
  let tensor = null;
  try {
    await decodeImageToPpm(bin, inputPath, ppmPath);
    const buf = await fs.promises.readFile(ppmPath);
    const { width, height, rgb } = parsePpm(buf);
    if (!width || !height) return [];

    const { faceapi, tf } = await loadServerFaceEngine();
    const intData = Int32Array.from(rgb);
    tensor = tf.tensor3d(intData, [height, width, 3], 'int32');

    const found = await faceapi
      .detectAllFaces(tensor, new faceapi.SsdMobilenetv1Options({ minConfidence: MIN_SCORE, maxResults: 12 }))
      .withFaceLandmarks()
      .withFaceDescriptors();

    const out = [];
    for (const d of found || []) {
      const box = d?.detection?.box;
      if (!box) continue;
      if (box.width < MIN_FACE_PX || box.height < MIN_FACE_PX) continue;
      out.push({
        b: [
          Math.round((box.x / width) * 10000) / 10000,
          Math.round((box.y / height) * 10000) / 10000,
          Math.round((box.width / width) * 10000) / 10000,
          Math.round((box.height / height) * 10000) / 10000,
        ],
        e: encodeEmb(d.descriptor),
        score: Number(d.detection.score) || 0,
      });
    }
    return out;
  } finally {
    if (tensor && typeof tensor.dispose === 'function') {
      try { tensor.dispose(); } catch {}
    }
    fs.promises.unlink(ppmPath).catch(() => {});
  }
}

async function downloadTelegramFile(msgId, destPath) {
  const { getDocInfo, streamRange } = await import('./telegram.js');
  const info = await getDocInfo(Number(msgId));
  if (!info?.size) throw new Error('media-not-found-in-telegram');
  const total = Number(info.size);
  const out = fs.createWriteStream(destPath);
  let written = 0;
  try {
    for await (const buf of streamRange(Number(msgId), 0, total - 1, { cacheable: false })) {
      if (!out.write(buf)) await new Promise((r) => out.once('drain', r));
      written += buf.length;
    }
  } finally {
    await new Promise((r) => out.end(r));
  }
  if (written < total) throw new Error('download-incomplete');
}

export async function loadReadablePhotoForFaceScan(row, destPath) {
  const accId = row.b2_account || 'b2_1';
  // Prefer lightweight B2 thumbnail first (fast, low bandwidth!), then B2 original (images only), then Telegram thumb/original
  if (row.b2_thumb_key && b2Configured()) {
    await getObjectToFile({ key: row.b2_thumb_key, accountId: accId, destPath });
    return true;
  }
  if (row.kind !== 'video' && row.b2_key && b2Configured()) {
    await getObjectToFile({ key: row.b2_key, accountId: accId, destPath });
    return true;
  }
  if (Number(row.thumb_msg_id) > 0 || (row.kind !== 'video' && Number(row.tg_msg_id) > 0)) {
    const { telegramConfigured } = await import('./telegram.js');
    if (telegramConfigured()) {
      if (Number(row.thumb_msg_id) > 0) {
        await downloadTelegramFile(Number(row.thumb_msg_id), destPath);
        return true;
      }
      if (row.kind !== 'video' && Number(row.tg_msg_id) > 0) {
        await downloadTelegramFile(Number(row.tg_msg_id), destPath);
        return true;
      }
    }
  }
  return false;
}

function makeUid(prefix) {
  return `${prefix}${crypto.randomBytes(5).toString('hex')}`;
}

export async function groupAndSaveFaces(me, photoId, dets = []) {
  if (!USERS[me]) throw new Error('Invalid user');
  return tx(async (c) => {
    const [peRes, faRes, ciRes] = await Promise.all([
      c.query('select id, name, circle_id, cover_face, hidden from people where owner = $1', [me]),
      c.query('select id, photo_id, box, emb, person_id, status, rej from faces where owner = $1', [me]),
      c.query('select id from circles where owner = $1', [me]),
    ]);
    const validCircles = new Set(ciRes.rows.map((r) => r.id));
    const people = peRes.rows.map((r) => ({
      id: r.id,
      name: r.name,
      circleId: r.circle_id || null,
      cover: r.cover_face || null,
      hidden: Boolean(r.hidden),
    }));
    const faces = faRes.rows.map((r) => ({
      id: r.id,
      p: r.photo_id,
      b: r.box,
      e: r.emb,
      v: decodeEmb(r.emb),
      pid: r.person_id || null,
      s: r.status,
      r: Array.isArray(r.rej) ? r.rej : [],
    }));
    const isNamedPerson = (person) => Boolean(person?.circleId && validCircles.has(person.circleId));

    const taken = [];
    const made = [];
    for (const d of dets) {
      const vec = decodeEmb(d.e);
      const by = membersOf(faces.filter((f) => f.s !== 'suggest'));
      let pid = bestPerson(vec, by, taken);
      let status = 'auto';
      let fresh = null;

      if (pid) {
        const person = people.find((x) => x.id === pid);
        status = isNamedPerson(person) ? 'suggest' : 'auto';
      } else {
        const ign = faces.filter((f) => f.s === 'ign' && f.v).map((f) => f.v);
        if (ign.length && nearScore(vec, ign) < IGN_MATCH) {
          pid = null;
          status = 'ign';
        } else {
          fresh = { id: makeUid('pp-'), name: '', circleId: null, cover: null, hidden: false };
          people.push(fresh);
          pid = fresh.id;
          status = 'auto';
          await c.query(
            'insert into people (id, owner, name, circle_id, cover_face, hidden) values ($1,$2,$3,$4,$5,$6) on conflict (owner, id) do nothing',
            [fresh.id, me, '', null, null, false]
          );
        }
      }

      if (pid) taken.push(pid);
      const fid = makeUid('fc-');
      const box = d.b.map((n) => Math.round(Math.min(1.5, Math.max(-0.5, Number(n))) * 10000) / 10000);
      await c.query(
        'insert into faces (id, owner, photo_id, box, emb, person_id, status) values ($1,$2,$3,$4::jsonb,$5,$6,$7) on conflict (id) do nothing',
        [fid, me, photoId, JSON.stringify(box), d.e, pid, status]
      );
      const rec = { id: fid, p: photoId, b: box, e: d.e, v: vec, pid, s: status, r: [] };
      faces.push(rec);
      made.push(rec);
    }

    await c.query(
      'insert into face_scans (owner, photo_id, n) values ($1,$2,$3) on conflict (owner, photo_id) do update set n = excluded.n, at = now()',
      [me, photoId, made.length]
    );

    // Tidy clearly matching unnamed groups
    const byAll = membersOf(faces.filter((f) => f.s !== 'suggest'));
    const namedFn = (id) => isNamedPerson(people.find((x) => x.id === id));
    const pairs = tidyPairs(byAll, namedFn);
    if (pairs.length) {
      for (const [fromId, intoId] of pairs) {
        await c.query('update faces set person_id = $3 where owner = $1 and person_id = $2', [me, fromId, intoId]);
        await c.query('delete from people where owner = $1 and id = $2', [me, fromId]);
      }
    }

    return { count: made.length, merged: pairs.length };
  });
}

export async function findNextUnscannedPhoto(me) {
  if (!dbConfigured() || !USERS[me]) return null;
  const isAdmin = USERS[me].role === 'admin';
  const { rows } = await query(
    `select p.id, p.owner, p.kind, p.name, p.mime, p.b2_key, p.b2_account, p.b2_thumb_key, p.tg_msg_id, p.thumb_msg_id
     from photos p
     left join albums a on a.id = p.album_id
     where p.deleted_at is null
       and p.vault_owner is null
       and ($2::boolean or p.owner = $1 or a.owner = $1 or p.shared_with @> jsonb_build_array($1::text))
       and not exists (select 1 from face_scans fs where fs.owner = $1 and fs.photo_id = p.id)
       and (
         (p.kind = 'video' and (p.b2_thumb_key is not null or p.thumb_msg_id is not null))
         or (p.kind != 'video' and (p.b2_thumb_key is not null or p.b2_key is not null or p.thumb_msg_id is not null or p.tg_msg_id > 0))
       )
     order by coalesce(p.taken_at, p.created_at) desc
     limit 1`,
    [me, isAdmin]
  );
  return rows[0] || null;
}

export async function scanPhotoRowOnServer(me, row) {
  const dir = path.join(os.tmpdir(), `nest_fscan_${crypto.randomBytes(6).toString('hex')}`);
  await fs.promises.mkdir(dir, { recursive: true });
  const imgPath = path.join(dir, 'input.bin');
  try {
    const got = await loadReadablePhotoForFaceScan(row, imgPath);
    if (!got) return { ok: false, skipped: true, reason: 'no-readable-image' };
    const dets = await detectFacesFromFile(imgPath);
    const saved = await groupAndSaveFaces(me, row.id, dets);
    return {
      ok: true,
      photoId: row.id,
      facesFound: saved.count,
      merged: saved.merged,
      backend: ENGINE_STATE.backend || 'wasm',
    };
  } finally {
    fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function scanOnePhotoByIdOnServer(me, photoId = '') {
  if (!dbConfigured() || !USERS[me]) throw new Error('Database not configured');
  const isAdmin = USERS[me].role === 'admin';
  let row = null;
  if (photoId) {
    const { rows } = await query(
      `select p.id, p.owner, p.kind, p.name, p.mime, p.b2_key, p.b2_account, p.b2_thumb_key, p.tg_msg_id, p.thumb_msg_id
       from photos p
       left join albums a on a.id = p.album_id
       where p.id = $2
         and p.deleted_at is null
         and p.vault_owner is null
         and ($3::boolean or p.owner = $1 or a.owner = $1 or p.shared_with @> jsonb_build_array($1::text))
       limit 1`,
      [me, String(photoId).slice(0, 80), isAdmin]
    );
    row = rows[0] || null;
  } else {
    row = await findNextUnscannedPhoto(me);
  }
  if (!row) return { ok: true, done: true, photoId: null, facesFound: 0 };
  return scanPhotoRowOnServer(me, row);
}

export function getServerFaceEngineInfo() {
  return {
    ready: Boolean(ENGINE_STATE.ready),
    backend: ENGINE_STATE.backend,
    lastError: ENGINE_STATE.lastError,
  };
}
