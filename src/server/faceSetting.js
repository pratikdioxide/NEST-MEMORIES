/* Per-user Auto face detection setting stored in Neon (tg_sync key 'face_auto:<userId>' = 'on' | 'off').
   Defaults to ON so newly added photos start scanning automatically right away.
   Survives restarts and syncs across all devices and Render workers. */
import { query } from './db.js';
import { USERS } from '../core/users.js';

const g = globalThis;
const CACHE = (g.__nestFaceSettings = g.__nestFaceSettings || new Map()); // userId -> { value, at }
const TTL_MS = 3000;

function keyFor(userId) {
  return `face_auto:${String(userId || '').trim()}`;
}

export async function getAutoFaceEnabled(userId) {
  const id = String(userId || '').trim();
  if (!id || !USERS[id]) return false;
  const hit = CACHE.get(id);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  try {
    const { rows } = await query('select value from tg_sync where key = $1', [keyFor(id)]);
    // Default ON unless explicitly turned OFF by the user
    const val = rows[0]?.value === 'off' ? false : true;
    CACHE.set(id, { value: val, at: Date.now() });
    return val;
  } catch {
    return hit ? hit.value : true;
  }
}

export async function setAutoFaceEnabled(userId, on) {
  const id = String(userId || '').trim();
  if (!id || !USERS[id]) throw new Error('Invalid user');
  const enabled = Boolean(on);
  await query(
    `insert into tg_sync (key, value) values ($1, $2)
     on conflict (key) do update set value = excluded.value`,
    [keyFor(id), enabled ? 'on' : 'off']
  );
  CACHE.set(id, { value: enabled, at: Date.now() });
  return enabled;
}

export async function listAutoFaceUsers() {
  const ids = Object.keys(USERS);
  const enabled = [];
  for (const id of ids) {
    if (await getAutoFaceEnabled(id)) enabled.push(id);
  }
  return enabled;
}
