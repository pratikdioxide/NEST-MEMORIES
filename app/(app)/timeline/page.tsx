import { getSession } from '@/lib/auth';
import { q } from '@/lib/db';
import Gallery from '@/components/Gallery';

export const dynamic = 'force-dynamic';

export default async function Timeline({ searchParams }: { searchParams: { year?: string; q?: string } }) {
  const admin = getSession() === 'admin';
  const years = (await q`SELECT extract(year FROM taken_at)::int AS y, count(*)::int AS n FROM media WHERE status = 'timeline' GROUP BY 1 ORDER BY 1 DESC`) as { y: number; n: number }[];
  const y = Number(searchParams.year);
  return (
    <div className="page">
      <div className="page-head"><div><h1>Timeline</h1><p className="muted">Every memory, newest first.</p></div></div>
      <Gallery admin={admin} years={years} initialYear={Number.isInteger(y) && y > 0 ? y : null} initialQ={(searchParams.q || '').slice(0, 60)}
        emptyText={admin ? 'No photos yet. Upload some, or sort the Lobby.' : 'No photos yet.'} />
    </div>
  );
}
