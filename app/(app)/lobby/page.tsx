import { redirect } from 'next/navigation';
import { getSession } from '@/lib/auth';
import { q } from '@/lib/db';
import LobbyManager from '@/components/LobbyManager';

export const dynamic = 'force-dynamic';

export default async function Lobby() {
  if (getSession() !== 'admin') redirect('/');
  const albums = (await q`SELECT id, name FROM albums ORDER BY name`) as { id: number; name: string }[];
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Lobby</h1>
          <p className="muted">Photos that are not in an album wait here, including everything you post in the Telegram channel. Pick some, choose an album, and move them in.</p>
        </div>
      </div>
      <LobbyManager albums={albums} />
    </div>
  );
}
