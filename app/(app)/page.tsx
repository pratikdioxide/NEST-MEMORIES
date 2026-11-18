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
  const T = `SELECT ${MEDIA_COLUMNS} FROM media WHERE status = 'timeline'`;

  try {
    const [heroRows, years, otd, latest, random, lobbyCount, lobbyThumbs] = await Promise.all([
      qp(`${T} ORDER BY taken_at DESC, id DESC LIMIT 9`),
      qp(`SELECT extract(year FROM taken_at)::int AS y, count(*)::int AS n FROM media WHERE status = 'timeline' GROUP BY 1 ORDER BY 1 DESC`),
      qp(`${T} AND extract(month FROM taken_at) = extract(month FROM now()) AND extract(day FROM taken_at) = extract(day FROM now())
          AND extract(year FROM taken_at) < extract(year FROM now()) ORDER BY taken_at DESC LIMIT 1`),
      qp(`${T} ORDER BY created_at DESC, id DESC LIMIT 1`),
      qp(`${T} ORDER BY random() LIMIT 1`),
      admin ? qp(`SELECT count(*)::int AS n FROM media WHERE status = 'lobby'`) : Promise.resolve([]),
      admin ? qp(`SELECT id FROM media WHERE status = 'lobby' ORDER BY created_at DESC LIMIT 3`) : Promise.resolve([]),
    ]);

    const stack = [
      otd[0] && { label: 'On this day', item: toItem(otd[0]) },
      latest[0] && { label: 'Latest upload', item: toItem(latest[0]) },
      random[0] && { label: 'A random memory', item: toItem(random[0]) },
    ].filter(Boolean) as { label: string; item: ReturnType<typeof toItem> }[];

    return (
      <HomeBento
        site={SITE}
        admin={admin}
        hero={heroRows.map(toItem)}
        years={years}
        stack={stack}
        lobby={admin ? { count: lobbyCount[0]?.n ?? 0, thumbs: lobbyThumbs.map((r: any) => Number(r.id)) } : null}
      />
    );
  } catch (e: any) {
    return (
      <div className="page setup">
        <h2>Almost ready</h2>
        <p>The site could not reach its database. Check that <code>DATABASE_URL</code> is set and run <code>npm run db:init</code> once.</p>
        <p className="muted">{String(e?.message || e)}</p>
      </div>
    );
  }
}
