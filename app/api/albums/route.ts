import { q } from '@/lib/db';
import { json, need } from '@/lib/http';

export const dynamic = 'force-dynamic';

export async function GET() {
  const a = need('any');
  if ('error' in a) return a.error;
  const rows = await q`
    SELECT a.id, a.name,
      count(m.id) FILTER (WHERE m.status = 'timeline')::int AS count,
      (SELECT id FROM media WHERE album_id = a.id AND status = 'timeline' ORDER BY taken_at DESC, id DESC LIMIT 1) AS cover
    FROM albums a LEFT JOIN media m ON m.album_id = a.id
    GROUP BY a.id ORDER BY a.name`;
  return json({ albums: rows.map((r: any) => ({ id: r.id, name: r.name, count: r.count, cover: r.cover ? Number(r.cover) : null })) });
}

export async function POST(req: Request) {
  const a = need('admin');
  if ('error' in a) return a.error;
  const b = await req.json().catch(() => null);
  const name = String(b?.name || '').trim().slice(0, 40);
  if (!name) return json({ error: 'Give the album a name.' }, 400);
  const rows = await q`INSERT INTO albums (name) VALUES (${name}) ON CONFLICT (name) DO NOTHING RETURNING id, name`;
  if (!rows[0]) return json({ error: 'An album with this name already exists.' }, 409);
  return json({ album: rows[0] });
}
