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
          <p className="muted">Photos posted straight into the Telegram channel wait here. Pick some, choose an album and date, then move them to the timeline.</p>
        </div>
      </div>
      <LobbyManager albums={albums} />
    </div>
  );
}
