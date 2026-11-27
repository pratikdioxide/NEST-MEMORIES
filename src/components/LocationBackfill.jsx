'use client';
import { useEffect, useState } from 'react';
import { useSession } from '../core/session';
import { useLibrary } from '../core/store';

export default function LocationBackfill() {
  const me = useSession();
  const { refresh } = useLibrary();
  const [stats, setStats] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = async (action) => {
    try {
      const r = await fetch('/api/locations', action ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) } : { cache: 'no-store' });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Could not load progress.');
      setStats(d); setError('');
    } catch (e) { setError(e.message); }
  };
  useEffect(() => {
    if (me?.role !== 'admin') return;
    load();
    const timer = setInterval(() => load(), 15000);
    return () => clearInterval(timer);
  }, [me?.role]); // eslint-disable-line react-hooks/exhaustive-deps
  if (me?.role !== 'admin') return null;
  const act = async (action) => { setBusy(true); try { await load(action); await refresh(); } finally { setBusy(false); } };
  const c = stats?.counts || {};
  return <section className="card-a" style={{ padding: 24 }}>
    <h2>Media locations</h2>
    <p className="card-sub">All existing media, new uploads and Telegram imports are checked automatically. Dates are never changed by this process.</p>
    <p className="hint">One original at a time is temporarily downloaded to read photo and video metadata. Progress survives restarts. Unknown means no reliable location was found; it is not guessed.</p>
    {stats && <>
      <p role="status">{c.found || 0} found · {c.manual || 0} manually set · {c.unknown || 0} unknown · {c.queued || 0} waiting · {c.processing || 0} processing · {c.error || 0} errors</p>
      {(!stats.configured || !stats.workerEnabled) && <p className="hint">Worker is disabled or Telegram is not configured. Set the server environment before resuming.</p>}
      <p className="hint">Queue: {stats.paused ? 'paused (current file may finish)' : 'active'}. Reverse geocoding: {stats.geocoding ? 'on — coordinates are sent to OpenStreetMap Nominatim' : 'off'}. Landmark recognition: {stats.landmarks ? 'on — previews are sent to Google Vision; results are suggestions' : 'off (optional server configuration)'}.</p>
      <div className="row-wrap" style={{ gap: 8 }}>
        <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => act(stats.paused ? 'resume' : 'pause')}>{stats.paused ? 'Resume location scan' : 'Pause location scan'}</button>
        <button className="btn btn-ghost btn-sm" disabled={busy || !(c.unknown || c.error)} onClick={() => { if (window.confirm('Retry unknown and failed media? This downloads their originals again when needed. Manual locations are kept.')) act('retry'); }}>Retry unknown / errors</button>
      </div>
      <p className="hint">Place names © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>. You can disable geocoding with LOCATION_GEOCODING=off.</p>
    </>}
    {error && <p role="alert" className="hint">{error}</p>}
  </section>;
}
