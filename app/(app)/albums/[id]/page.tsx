import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getSession } from '@/lib/auth';
import { q } from '@/lib/db';
import Gallery from '@/components/Gallery';

export const dynamic = 'force-dynamic';

export default async function AlbumPage({ params }: { params: { id: string } }) {
  const id = Number(params.id);
  if (!Number.isInteger(id)) notFound();
  const rows = await q`SELECT name FROM albums WHERE id = ${id}`;
  if (!rows[0]) notFound();
  return (
    <div className="page">
      <div className="page-head">
        <div><h1>{rows[0].name}</h1><p className="muted"><Link href="/albums">All albums</Link></p></div>
      </div>
      <Gallery admin={getSession() === 'admin'} album={id} emptyText="This album is empty." />
    </div>
  );
}
