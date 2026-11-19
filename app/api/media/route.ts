import { qp } from '@/lib/db';
import { json, need } from '@/lib/http';
import { LIMITS } from '@/lib/limits';
import { MEDIA_COLUMNS, toItem } from '@/lib/media';
import { deleteMessage } from '@/lib/telegram';

export const dynamic = 'force-dynamic';

/** GET /api/media?status=lobby|albums&album=1&q=diwali&cursor=...&limit=60  (lobby = photos with no album) */
export async function GET(req: Request) {
  const a = need('any');
  if ('error' in a) return a.error;
  const p = new URL(req.url).searchParams;

  const status = p.get('status') === 'lobby' ? 'lobby' : 'timeline';
  if (status === 'lobby' && a.role !== 'admin') return json({ error: 'Only the admin can see the Lobby.' }, 403);

  const limit = Math.min(Math.max(Number(p.get('limit')) || LIMITS.pageSize, 1), LIMITS.pageSize);
  const params: any[] = [];
  const where = [status === 'lobby' ? 'album_id IS NULL' : 'album_id IS NOT NULL'];
  const add = (sqlText: string, ...vals: any[]) => {
    const marks = vals.map((v) => { params.push(v); return `$${params.length}`; });
    where.push(sqlText.replace(/\?/g, () => marks.shift() as string));
  };
  const album = Number(p.get('album'));
  if (Number.isInteger(album) && album > 0) add('album_id = ?', album);
  const year = Number(p.get('year'));
  if (Number.isInteger(year) && year > 1800 && year < 3000) {
    add('taken_at >= make_date(?::int, 1, 1) AND taken_at < make_date(?::int + 1, 1, 1)', year, year);
  }
  const search = (p.get('q') || '').trim().slice(0, 60);
  if (search) add(`caption ILIKE '%' || ? || '%'`, search);
  const cursor = p.get('cursor');
  if (cursor) {
    const [t, id] = cursor.split('|');
    if (t && /^\d+$/.test(id || '') && !isNaN(new Date(t).getTime())) {
      add('(taken_at, id) < (?::timestamptz, ?::bigint)', t, id);
    }
  }
  const rows = await qp(
    `SELECT ${MEDIA_COLUMNS} FROM media WHERE ${where.join(' AND ')} ORDER BY taken_at DESC, id DESC LIMIT ${limit + 1}`,
    params,
  );
  const more = rows.length > limit;
  const items = rows.slice(0, limit).map(toItem);
  const last = items[items.length - 1];
  return json({ items, nextCursor: more && last ? `${last.takenAt}|${last.id}` : null });
}

function cleanIds(v: unknown): number[] | null {
  if (!Array.isArray(v) || !v.length || v.length > LIMITS.bulkMaxIds) return null;
  const ids = v.map(Number);
  return ids.every((n) => Number.isInteger(n) && n > 0) ? ids : null;
}

/** PATCH { ids, caption?, takenAt?, albumId? } - edit items or move them into an album (admin). albumId null = back to the Lobby. */
export async function PATCH(req: Request) {
  const a = need('admin');
  if ('error' in a) return a.error;
  const b = await req.json().catch(() => null);
  const ids = cleanIds(b?.ids);
  if (!ids) return json({ error: `Pick between 1 and ${LIMITS.bulkMaxIds} items.` }, 400);

  const params: any[] = [ids];
  const sets: string[] = [];
  const set = (col: string, val: any, cast = '') => { params.push(val); sets.push(`${col} = $${params.length}${cast}`); };
  if ('caption' in b) set('caption', b.caption ? String(b.caption).slice(0, LIMITS.captionMaxChars) : null);
  if (b.takenAt) {
    const d = new Date(b.takenAt);
    if (isNaN(d.getTime())) return json({ error: 'Bad date.' }, 400);
    set('taken_at', d.toISOString(), '::timestamptz');
  }
  if ('albumId' in b) set('album_id', Number.isInteger(b.albumId) ? b.albumId : null, '::int');
  if (!sets.length) return json({ error: 'Nothing to change.' }, 400);

  await qp(`UPDATE media SET ${sets.join(', ')} WHERE id = ANY($1::bigint[])`, params);
  return json({ ok: true, changed: ids.length });
}

/** DELETE { ids } - removes from the site and (unless turned off) from the Telegram channel. */
export async function DELETE(req: Request) {
  const a = need('admin');
  if ('error' in a) return a.error;
  const b = await req.json().catch(() => null);
  const ids = cleanIds(b?.ids);
  if (!ids) return json({ error: `Pick between 1 and ${LIMITS.bulkMaxIds} items.` }, 400);

  const rows = await qp(`DELETE FROM media WHERE id = ANY($1::bigint[]) RETURNING message_id`, [ids]);
  if (process.env.DELETE_FROM_TELEGRAM !== 'false') {
    const msgs = rows.map((r: any) => Number(r.message_id)).filter(Boolean);
    for (let i = 0; i < msgs.length; i += 5) {
      await Promise.all(msgs.slice(i, i + 5).map((m) => deleteMessage(m)));
    }
  }
  return json({ ok: true, deleted: rows.length });
}
