import Link from 'next/link';
import { getSession } from '@/lib/auth';
import { q } from '@/lib/db';
import { AlbumCreate } from '@/components/Forms';

export const dynamic = 'force-dynamic';

export default async function Albums() {
  const admin = getSession() === 'admin';
  const albums = await q`
    SELECT a.id, a.name, count(m.id) FILTER (WHERE m.status = 'timeline')::int AS count,
      (SELECT id FROM media WHERE album_id = a.id AND status = 'timeline' ORDER BY taken_at DESC, id DESC LIMIT 1) AS cover
    FROM albums a LEFT JOIN media m ON m.album_id = a.id GROUP BY a.id ORDER BY a.name`;
  return (
    <div className="page">
      <div className="page-head">
        <div><h1>Albums</h1><p className="muted">Events and places, grouped together.</p></div>
        {admin && <AlbumCreate />}
      </div>
      {!albums.length && <div className="empty">{admin ? 'No albums yet. Create one above, then pick it when you upload or sort the Lobby.' : 'No albums yet.'}</div>}
      <div className="albums">
        {albums.map((a: any) => (
          <Link key={a.id} href={`/albums/${a.id}`} className="album">
            {a.cover && <img src={`/api/file/${a.cover}?kind=thumb`} alt="" loading="lazy" />}
            <div><b>{a.name}</b><br /><small>{a.count} {a.count === 1 ? 'memory' : 'memories'}</small></div>
          </Link>
        ))}
      </div>
    </div>
  );
}
