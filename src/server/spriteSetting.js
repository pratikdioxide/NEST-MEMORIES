/* The one switch for video sprite sheets (the hover preview on the progress bar). Stored in Neon (tg_sync key 'sprites_enabled' = on | off),
   so it survives restarts and deploys and is the same for every device.
   OFF (the default): nothing is made, for old OR new videos, by the server or by any browser. Sheets that already exist keep working.
   ON: new uploads are made first, then every video that was left out, one at a time. */
import { query } from './db';

const g = globalThis;
const S = (g.__nestSpriteSetting = g.__nestSpriteSetting || { value: null, at: 0 });
const TTL_MS = 3000; // the video page asks on every open; a few seconds of memory keeps that off the database

export async function getSpritesEnabled() {
  if (S.value !== null && Date.now() - S.at < TTL_MS) return S.value;
  try {
    const { rows } = await query("select value from tg_sync where key = 'sprites_enabled'");
    S.value = rows[0]?.value === 'on';
    S.at = Date.now();
  } catch (e) {
    if (S.value === null) return false; // cannot tell: make nothing
  }
  return S.value;
}

export async function setSpritesEnabled(on) {
  await query("insert into tg_sync (key, value) values ('sprites_enabled', $1) on conflict (key) do update set value = excluded.value", [on ? 'on' : 'off']);
  S.value = Boolean(on);
  S.at = Date.now();
  return S.value;
}
