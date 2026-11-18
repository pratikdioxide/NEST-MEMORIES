import Link from 'next/link';
import { getSession } from '@/lib/auth';
import { qp } from '@/lib/db';
import { fmtDate } from '@/lib/format';
import { AlbumCreate } from '@/components/Forms';

export const dynamic = 'force-dynamic';

export default async function Albums({ searchParams }: { searchParams: { year?: string; q?: string } }) {
  const admin = getSession() === 'admin';
  const year = Number(searchParams.year);
  const yearFilter = Number.isInteger(year) && year > 1800 && year < 3000 ? year : null;
  const search = (searchParams.q || '').trim().slice(0, 40);

  const [albums, years] = await Promise.all([
    qp(
      `SELECT a.id, a.name, to_char(a.event_date, 'YYYY-MM-DD') AS date, count(m.id)::int AS count,
         (SELECT id FROM media WHERE album_id = a.id ORDER BY taken_at DESC, id DESC LIMIT 1) AS cover
       FROM albums a LEFT JOIN media m ON m.album_id = a.id
       WHERE ($1::int IS NULL OR extract(year FROM a.event_date) = $1::int)
         AND ($2 = '' OR a.name ILIKE '%' || $2 || '%')
       GROUP BY a.id ORDER BY a.event_date DESC, a.id DESC`,
      [yearFilter, search],
    ),
    qp(`SELECT DISTINCT extract(year FROM event_date)::int AS y FROM albums ORDER BY 1 DESC`),
  ]);

  return (
    <div className="page">
      <div className="page-head">
        <div><h1>Albums</h1><p className="muted">Every photo lives in an album. Newest album date first.</p></div>
        {admin && <AlbumCreate />}
      </div>

      <div className="row" style={{ marginBottom: 14 }}>
        <form action="/albums" className="search-pill" style={{ background: 'var(--frame)', flex: '1 1 220px', maxWidth: 360 }}>
          <input name="q" defaultValue={search} placeholder="Search albums" aria-label="Search albums" />
          {yearFilter && <input type="hidden" name="year" value={yearFilter} />}
        </form>
        {years.length > 0 && (
          <div className="row" role="group" aria-label="Filter by year">
            <Link href="/albums" className={`chip${!yearFilter ? ' on' : ''}`}>All years</Link>
            {years.map((y: any) => (
              <Link key={y.y} href={`/albums?year=${y.y}`} className={`chip${yearFilter === y.y ? ' on' : ''}`}>{y.y}</Link>
            ))}
          </div>
        )}
      </div>

      {!albums.length && (
        <div className="empty">
          {admin ? 'No albums here yet. Create one above, then move photos into it from the Lobby.' : 'No albums here yet.'}
        </div>
      )}
      <div className="albums">
        {albums.map((a: any) => (
          <Link key={a.id} href={`/albums/${a.id}`} className="album">
            {a.cover && <img src={`/api/file/${a.cover}?kind=thumb`} alt="" loading="lazy" />}
            <div><b>{a.name}</b><br /><small>{fmtDate(`${a.date}T00:00:00Z`)} · {a.count} {a.count === 1 ? 'photo' : 'photos'}</small></div>
          </Link>
        ))}
      </div>
    </div>
  );
}
