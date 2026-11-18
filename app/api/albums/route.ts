import { qp } from '@/lib/db';
import { json, need, validDate } from '@/lib/http';

export const dynamic = 'force-dynamic';

export async function GET() {
  const a = need('any');
  if ('error' in a) return a.error;
  const rows = await qp(`
    SELECT a.id, a.name, to_char(a.event_date, 'YYYY-MM-DD') AS date, count(m.id)::int AS count,
      (SELECT id FROM media WHERE album_id = a.id ORDER BY taken_at DESC, id DESC LIMIT 1) AS cover
    FROM albums a LEFT JOIN media m ON m.album_id = a.id
    GROUP BY a.id ORDER BY a.event_date DESC, a.id DESC`);
  return json({ albums: rows.map((r: any) => ({ id: r.id, name: r.name, date: r.date, count: r.count, cover: r.cover ? Number(r.cover) : null })) });
}

export async function POST(req: Request) {
  const a = need('admin');
  if ('error' in a) return a.error;
  const b = await req.json().catch(() => null);
  const name = String(b?.name || '').trim().slice(0, 40);
  if (!name) return json({ error: 'Give the album a name.' }, 400);
  if (b?.date && !validDate(b.date)) return json({ error: 'Bad date.' }, 400);
  const rows = await qp(
    `INSERT INTO albums (name, event_date) VALUES ($1, COALESCE($2::date, CURRENT_DATE))
     ON CONFLICT (name) DO NOTHING RETURNING id, name`,
    [name, b?.date || null],
  );
  if (!rows[0]) return json({ error: 'An album with this name already exists.' }, 409);
  return json({ album: rows[0] });
}
