'use client';
import { useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import InfoTip from './InfoTip';
import { Issues } from './VideoPreviewsCard';
import { useLibrary } from '../core/store';
import { useSession } from '../core/session';
import { isAdmin } from '../core/users';
import { grabSharpPoster } from '../core/media';
import { fmtBytes, plural } from '../core/utils';

function Bar({ value, total }) {
  const pct = total > 0 ? Math.max(value > 0 ? 2 : 0, Math.round((value / total) * 100)) : 0;
  return <span className="ss-bar" aria-hidden="true"><i style={{ width: `${pct}%` }} /></span>;
}

/* Settings -> Storage -> "Video thumbnails" (admin only). The server makes sharp 960 px thumbnails for videos up to 500 MB;
   videos over 500 MB are skipped by the server and listed below so the admin can make them in their PC browser (matching Video previews). */
export default function VideoThumbsCard() {
  const me = useSession();
  const { refresh } = useLibrary();
  const admin = isAdmin(me);
  const [st, setSt] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const load = async (action, id) => {
    try {
      const r = await fetch('/api/thumbs', action
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, id }) }
        : { cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Could not reach the server.');
      setSt(j); setErr('');
    } catch (e) {
      setErr(e.message || 'Could not reach the server.');
    }
  };
  const act = async (action, id) => { setBusy(true); await load(action, id); setBusy(false); };

  // Videos over the server limit (500 MB): the PC browser cuts a sharp 960 px thumbnail and saves it to the server.
  const [bId, setBId] = useState('');
  const [bPct, setBPct] = useState(0);
  const makeInBrowser = async (x) => {
    setBId(x.id); setBPct(5); setErr('');
    try {
      const shot = await grabSharpPoster(`/api/media/${encodeURIComponent(x.id)}`, {
        maxSide: 960,
        onProgress: (p) => setBPct(p),
      });
      if (!shot?.thumb) throw new Error('decode');
      setBPct(92);
      const fd = new FormData();
      fd.append('thumb', shot.thumb, 'thumb.jpg');
      const r = await fetch(`/api/media/${encodeURIComponent(x.id)}/thumb`, { method: 'POST', body: fd });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.saved) throw new Error(j.error || 'save');
      setBPct(100);
      await refresh();
    } catch (e) {
      setErr(`Could not make the thumbnail for ${x.name} in this browser.`);
    }
    setBId('');
    await load();
  };

  const stateRef = useRef('stop');
  stateRef.current = st?.state || 'stop';
  useEffect(() => {
    if (!admin) return undefined;
    load();
    let t;
    const loop = () => {
      t = setTimeout(async () => { if (document.visibilityState === 'visible') await load(); loop(); }, stateRef.current === 'run' ? 3000 : 15000);
    };
    loop();
    return () => clearTimeout(t);
  }, [admin]);

  if (!admin || (!st && !err)) return null;
  const run = st?.state === 'run', paused = st?.state === 'pause';
  const w = st?.working;
  const vault = st?.vault;
  return (
    <section className="card-a m-storage m-vpreviews">
      <div className="ss-head">
        <div>
          <h2 className="vp-title">Video thumbnails
            <InfoTip label="About video thumbnails">Makes a new, sharper thumbnail for videos up to {st?.maxMb || 500} MB on the server, one at a time, so you can switch your PC off. Videos over {st?.maxMb || 500} MB can be made in your PC browser below, and Private Vault videos are skipped.</InfoTip>
          </h2>
        </div>
      </div>
      <div className="ss-job" role="status">
        {st && (
          <>
            <div className="ss-job-count"><b>{st.done.toLocaleString()} / {st.total.toLocaleString()}</b> done{st.failed ? ` · ${st.failed} failed` : ''}{st.tooBig ? ` · ${st.tooBig} skipped (over ${st.maxMb} MB)` : ''}{vault?.count ? ` · ${vault.count} in Private Vault skipped` : ''}</div>
            <Bar value={st.done} total={st.total} />
            {(run || paused) && (
              <p className="hint">
                {paused ? 'Paused.' : w ? `Working on ${w.name || 'a video'} (${w.stage === 'download' ? `downloading ${w.pct || 0}%` : w.stage === 'ffmpeg' ? 'cutting the frame' : w.stage === 'upload' ? 'saving' : 'starting'}).` : 'Waiting for the next video…'}
              </p>
            )}
            {st.lastError && <p className="hint">Last problem: {st.lastError}</p>}
            <div className="ss-job-btns">
              {!run && !paused && st.pending > 0 && <button type="button" className="btn btn-orange" disabled={busy} onClick={() => act('start')}>Make all new thumbnails</button>}
              {!run && !paused && st.pending === 0 && st.failed === 0 && (
                <span className="hint">
                  {st.tooBig > 0 ? `All videos under ${st.maxMb} MB have sharp thumbnails. Use your PC browser below for larger ones.` : 'Every video has its new thumbnail.'}
                </span>
              )}
              {run && <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => act('pause')}>Pause</button>}
              {paused && <button type="button" className="btn btn-orange" disabled={busy} onClick={() => act('start')}>Resume</button>}
              {(run || paused) && <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => act('stop')}>Stop</button>}
              {st.failed > 0 && !run && <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => act('retry')}>Try the failed ones again</button>}
            </div>
            <Issues title="Failed" icon="alert" items={st.failedList} onRetry={(id) => act('retryOne', id)} busy={busy} />
            <Issues title="Skipped" icon="skipFwd" items={st.skippedList} onBrowser={makeInBrowser} browserId={bId} browserPct={bPct} busy={busy} />
            {vault?.count > 0 && (
              <div className="vp-issues">
                <h4 className="vp-h"><Icon name="lock" size={14} strokeWidth={2.3} />Skipped: Private Vault<small>{plural(vault.count, 'video')} · {fmtBytes(vault.bytes)}</small></h4>
                <p className="vp-why">{vault.reason} Their names stay private.</p>
              </div>
            )}
          </>
        )}
        {err && <p className="hint">{err}</p>}
      </div>
    </section>
  );
}