import { redirect } from 'next/navigation';
import { getSession } from '@/lib/auth';
import { q } from '@/lib/db';
import { clientLimits } from '@/lib/limits';
import Uploader from '@/components/Uploader';

export const dynamic = 'force-dynamic';

export default async function UploadPage() {
  if (getSession() !== 'admin') redirect('/');
  const albums = (await q`SELECT id, name FROM albums ORDER BY name`) as { id: number; name: string }[];
  return (
    <div className="page">
      <div className="page-head"><div><h1>Upload</h1><p className="muted">Photos go to your Telegram channel at original quality. Pick an album, or leave it empty and sort them later in the Lobby.</p></div></div>
      <Uploader limits={clientLimits()} albums={albums} />
    </div>
  );
}
