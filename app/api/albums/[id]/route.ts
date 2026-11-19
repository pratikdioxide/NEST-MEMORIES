import { qp } from '@/lib/db';
import { json, need, validDate } from '@/lib/http';

export const dynamic = 'force-dynamic';

/** PATCH { name?, date?, applyToPhotos? } - rename an album or change its date (admin). */
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const a = need('admin');
  if ('error' in a) return a.error;
  const id = Number(params.id);
  if (!Number.isInteger(id)) return json({ error: 'Bad id.' }, 400);
  const b = await req.json().catch(() => null);
  if (!b) return json({ error: 'Bad request.' }, 400);

  const sets: string[] = [];
  const vals: any[] = [id];
  if (typeof b.name === 'string') {
    const name = b.name.trim().slice(0, 40);
    if (!name) return json({ error: 'The name cannot be empty.' }, 400);
    vals.push(name); sets.push(`name = $${vals.length}`);
  }
  if (b.date != null) {
    if (!validDate(b.date)) return json({ error: 'Bad date.' }, 400);
    vals.push(b.date); sets.push(`event_date = $${vals.length}::date`);
  }
  if (!sets.length) return json({ error: 'Nothing to change.' }, 400);

  try {
    const rows = await qp(`UPDATE albums SET ${sets.join(', ')} WHERE id = $1 RETURNING id`, vals);
    if (!rows[0]) return json({ error: 'Album not found.' }, 404);
  } catch (e: any) {
    if (e?.code === '23505') return json({ error: 'An album with this name already exists.' }, 409);
    throw e;
  }
  // optional: give every photo in the album this date (noon, so the day never shifts)
  if (b.applyToPhotos && b.date) {
    await qp(`UPDATE media SET taken_at = $2::timestamptz WHERE album_id = $1`, [id, `${b.date}T12:00:00Z`]);
  }
  return json({ ok: true });
}
