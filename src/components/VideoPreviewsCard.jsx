'use client';
import { useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import InfoTip from './InfoTip';
import { useSession } from '../core/session';
import { isAdmin } from '../core/users';
import { fmtBytes, plural } from '../core/utils';

function Bar({ value, total }) {
  const pct = total > 0 ? Math.max(value > 0 ? 2 : 0, Math.round((value / total) * 100)) : 0;
  return <span className="ss-bar" aria-hidden="true"><i style={{ width: `${pct}%` }} /></span>;
}

/* One list of videos with their size and the reason (failed / skipped) */
function Issues({ title, items, icon }) {
  if (!items?.length) return null;
  const sum = items.reduce((a, x) => a + (x.size || 0), 0);
  return (
    <div className="vp-issues">
      <h4 className="vp-h"><Icon name={icon} size={14} strokeWidth={2.3} />{title}<small>{plural(items.length, 'video')} · {fmtBytes(sum)}</small></h4>
      <ul className="vp-list">
        {items.map((x) => (
          <li key={x.id}>
            <div className="vp-top"><span className="vp-name" title={x.name}>{x.name}</span><b className="vp-size">{fmtBytes(x.size)}</b></div>
            <p className="vp-why">{x.reason}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* Settings -> Storage -> its own box after "Storage" (admin only). The button only switches a flag in the database; the SERVER
   then makes the hover previews one video at a time (even with this PC off). Shows the count, Pause / Stop, and which videos
   failed or were skipped, with their sizes and the reason. */
export default function VideoPreviewsCard() {
  const me = useSession();
  const admin = isAdmin(me);
  const [st, setSt] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const load = async (action) => {
    try {
      const r = await fetch('/api/sprites', action
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) }
        : { cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Could not reach the server.');
      setSt(j); setErr('');
    } catch (e) {
      setErr(e.message || 'Could not reach the server.');
    }
  };
  const act = async (action) => { setBusy(true); await load(action); setBusy(false); };

  // poll: fast while the job runs, slow otherwise, and only while the tab is visible
  const stateRef = useRef('stop');
  stateRef.current = st?.state || 'stop';
  useEffect(() => {
    if (!admin) return undefined;
    load();
    let t;
    const loop = () => {
      t = setTimeout(async () => { if (document.visibilityState === 'visible') await load(); loop(); }, stateRef.current === 'run' ? 4000 : 15000);
    };
    loop();
    return () => clearTimeout(t);
  }, [admin]);

  if (!admin || (!st && !err)) return null;
  const run = st?.state === 'run', paused = st?.state === 'pause';
  const left = st ? st.pending : 0;
  const w = st?.working;
  const vault = st?.vault;
  return (
    <section className="card-a m-storage m-vpreviews">
      <div className="ss-head">
        <div>
          <h2 className="vp-title">Video previews
            <InfoTip label="About video previews">The hover preview on the video progress bar. The server makes them for all old and new videos, one at a time, so you can switch your PC off. Private Vault videos are skipped.</InfoTip>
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
                {paused ? 'Paused.' : w ? `Working on ${w.name || 'a video'} (${w.stage === 'download' ? `downloading ${w.pct || 0}%` : w.stage === 'ffmpeg' ? 'making frames' : w.stage === 'upload' ? 'uploading' : 'starting'}).` : 'Waiting for the next video…'}
              </p>
            )}
            {st.lastError && <p className="hint">Last problem: {st.lastError}</p>}
            <div className="ss-job-btns">
              {!run && !paused && left > 0 && <button type="button" className="btn btn-orange" disabled={busy} onClick={() => act('start')}>Generate all video previews</button>}
              {!run && !paused && left === 0 && st.failed === 0 && <span className="hint">Every video has its preview.</span>}
              {run && <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => act('pause')}>Pause</button>}
              {paused && <button type="button" className="btn btn-orange" disabled={busy} onClick={() => act('start')}>Resume</button>}
              {(run || paused) && <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => act('stop')}>Stop</button>}
              {st.failed > 0 && !run && <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => act('retry')}>Try the failed ones again</button>}
            </div>

            <Issues title="Failed" icon="alert" items={st.failedList} />
            <Issues title="Skipped" icon="skipFwd" items={st.skippedList} />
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
