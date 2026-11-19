import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getSession } from '@/lib/auth';
import { qp } from '@/lib/db';
import AlbumHeader from '@/components/AlbumHeader';
import Gallery from '@/components/Gallery';

export const dynamic = 'force-dynamic';

export default async function AlbumPage({ params }: { params: { id: string } }) {
  const id = Number(params.id);
  if (!Number.isInteger(id)) notFound();
  const rows = await qp(
    `SELECT a.id, a.name, to_char(a.event_date, 'YYYY-MM-DD') AS date, a.created_at,
            (SELECT count(*)::int FROM media WHERE album_id = a.id) AS count
     FROM albums a WHERE a.id = $1`,
    [id],
  );
  const a = rows[0];
  if (!a) notFound();
  const admin = getSession() === 'admin';
  return (
    <div className="page">
      <p className="muted" style={{ margin: '0 0 10px' }}><Link href="/albums">All albums</Link></p>
      <AlbumHeader
        album={{ id: a.id, name: a.name, date: a.date, createdAt: new Date(a.created_at).toISOString(), count: a.count }}
        admin={admin}
      />
      <Gallery admin={admin} album={id} emptyText="This album is empty." />
    </div>
  );
}
