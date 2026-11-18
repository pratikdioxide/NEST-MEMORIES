import { redirect } from 'next/navigation';
import { getSession } from '@/lib/auth';
import { qp } from '@/lib/db';
import { MEDIA_COLUMNS, toItem } from '@/lib/media';
import { SITE } from '@/lib/site';
import HomeBento from '@/components/HomeBento';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const role = getSession();
  if (!role) redirect('/login');
  const admin = role === 'admin';

  try {
    const [heroRows, allAlbums, years, albumCards, lobbyCount, lobbyThumbs] = await Promise.all([
      // slideshow: newest photos that are inside an album
      qp(`SELECT ${MEDIA_COLUMNS} FROM media WHERE album_id IS NOT NULL ORDER BY taken_at DESC, id DESC LIMIT 9`),
      qp(`SELECT id, name FROM albums`),
      // years that have albums (by album date)
      qp(`SELECT extract(year FROM event_date)::int AS y, count(*)::int AS n FROM albums GROUP BY 1 ORDER BY 1 DESC`),
      // the 3 albums with the newest uploads, each with its newest photo as the cover
      qp(`SELECT a.id, a.name, count(m.id)::int AS count,
            (SELECT id FROM media WHERE album_id = a.id ORDER BY taken_at DESC, id DESC LIMIT 1) AS cover
          FROM albums a JOIN media m ON m.album_id = a.id
          GROUP BY a.id ORDER BY max(m.created_at) DESC LIMIT 3`),
      // Lobby = photos that are not in any album
      admin ? qp(`SELECT count(*)::int AS n FROM media WHERE album_id IS NULL`) : Promise.resolve([]),
      admin ? qp(`SELECT id FROM media WHERE album_id IS NULL ORDER BY created_at DESC LIMIT 5`) : Promise.resolve([]),
    ]);

    const albumNames: Record<number, string> = {};
    allAlbums.forEach((a: any) => { albumNames[a.id] = a.name; });

    return (
      <HomeBento
        quote={SITE.quote}
        admin={admin}
        hero={heroRows.map(toItem)}
        albumNames={albumNames}
        years={years}
        albums={albumCards.map((a: any) => ({ id: a.id, name: a.name, count: a.count, cover: a.cover ? Number(a.cover) : null }))}
        lobby={admin ? { count: lobbyCount[0]?.n ?? 0, thumbs: lobbyThumbs.map((r: any) => Number(r.id)) } : null}
      />
    );
  } catch (e: any) {
    return (
      <div className="page setup">
        <h2>Almost ready</h2>
        <p>The site could not reach its database. Check that <code>DATABASE_URL</code> is set in Vercel and redeploy.</p>
        <p className="muted">{String(e?.message || e)}</p>
      </div>
    );
  }
}
