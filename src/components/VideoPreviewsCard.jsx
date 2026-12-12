'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { confirmDialog } from '../core/confirm';
import Icon from './Icon';
import InfoTip from './InfoTip';
import PhotoImg from './PhotoImg';
import { useLibrary } from '../core/store';
import { useUI } from '../core/ui';
import { useSession } from '../core/session';
import { loadOrBuildSprites } from '../core/spriteGenerator';
import { isAdmin } from '../core/users';
import { fmtBytes, fmtDate, fmtDur, plural } from '../core/utils';

function Bar({ value, total }) {
  const pct = total > 0 ? Math.max(value > 0 ? 2 : 0, Math.round((value / total) * 100)) : 0;
  return <span className="ss-bar" aria-hidden="true"><i style={{ width: `${pct}%` }} /></span>;
}

/* One list of videos: thumbnail (tap to play), name, date, where it lives (event) and the reason */
export function Issues({ title, items, icon, onRetry, onUsePoster, busy, locked = false, onBrowser, browserId, browserPct }) {
  const { photos, albums } = useLibrary();
  const { openViewer } = useUI();
  const byId = useMemo(() => new Map(photos.map((p) => [p.id, p])), [photos]);
  const albumOf = useMemo(() => new Map(albums.map((a) => [a.id, a])), [albums]);
  if (!items?.length) return null;
  const sum = items.reduce((a, x) => a + (x.size || 0), 0);
  return (
    <div className="vp-issues">
      <h4 className="vp-h"><Icon name={icon} size={14} strokeWidth={2.3} />{title}<small>{plural(items.length, 'video')} · {fmtBytes(sum)}</small></h4>
      <ul className="vp-list">
        {items.map((x) => {
          const p = byId.get(x.id);
          const al = p?.albumId ? albumOf.get(p.albumId) : null;
          const pos = p ? `${al ? `Event: ${al.title}` : 'Not in an event'}${p.takenAt ? ` · ${fmtDate(p.takenAt)}` : ''}${p.duration ? ` · ${fmtDur(p.duration)}` : ''}` : '';
          return (
            <li key={x.id}>
              <button type="button" className="vp-thumb" disabled={!p} onClick={() => p && openViewer([p.id], 0, al ? { albumId: al.id } : {})} aria-label={`Play ${x.name}`}>
                {p ? <PhotoImg photo={p} badge="sm" /> : <Icon name="video" size={20} />}
              </button>
              <div className="vp-info">
                <div className="vp-top"><span className="vp-name" title={x.name}>{x.name}</span><b className="vp-size">{fmtBytes(x.size)}</b></div>
                {pos && <p className="vp-pos">{pos}</p>}
                <p className="vp-why">{x.reason}</p>
                {(onRetry || onUsePoster || onBrowser) && (
                  <div className="vp-acts">
                    {onRetry && <button type="button" className="vp-retry" disabled={busy || locked} title={locked ? 'Turn video previews on first' : undefined} onClick={() => onRetry(x.id)}>Try again</button>}
                    {onUsePoster && <button type="button" className="vp-retry" disabled={busy} onClick={() => onUsePoster(x.id)}>Use image preview</button>}
                    {onBrowser && <button type="button" className="vp-retry" disabled={busy || locked || !!browserId} title={locked ? 'Turn video previews on first' : undefined} onClick={() => onBrowser(x)}>{browserId === x.id ? `Making in this browser… ${browserPct}%` : 'Make in this PC browser'}</button>}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* Settings -> Storage -> Video previews (admin only). ONE switch:
   OFF = no previews are made, for old or new videos (previews that already exist keep working).
   ON  = automatic: new uploads first, then every video that was left out. Videos over the server limit are made in the PC browser (below). */
export default function VideoPreviewsCard() {
  const me = useSession();
  const admin = isAdmin(me);
  const [st, setSt] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const load = async (action, extra = {}) => {
    try {
      const r = await fetch('/api/sprites', action
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...extra }) }
        : { cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Could not reach the server.');
      setSt(j); setErr('');
    } catch (e) {
      setErr(e.message || 'Could not reach the server.');
    }
  };
  const act = async (action, extra) => { setBusy(true); await load(action, extra); setBusy(false); };
  // Videos over the server limit (500 MB): the PC browser makes the preview and saves it to the server. Keep this tab open.
  const [bId, setBId] = useState('');
  const [bPct, setBPct] = useState(0);
  const makeInBrowser = async (x) => {
    setBId(x.id); setBPct(0); setErr('');
    try {
      const idx = await loadOrBuildSprites({
        photoId: x.id,
        src: `/api/media/${encodeURIComponent(x.id)}`,
        onUpdate: (u) => setBPct(Math.round((u.progress || 0) * 100)),
      });
      if (idx?.mode === 'poster') {
        await fetch('/api/sprites', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'usePoster', id: x.id }) });
      } else if (!idx) {
        setErr(`Could not make the preview for ${x.name} in this browser.`);
      }
    } catch (e) {
      setErr(`Could not make the preview for ${x.name} in this browser.`);
    }
    setBId('');
    await load();
  };
  const toggle = async () => {
    if (!st || busy) return;
    if (!st.enabled && st.pending > 0) {
      const ok = await confirmDialog({
        title: 'Turn on video previews?',
        text: `${plural(st.pending, 'video')} without a preview will be made automatically in the background, one at a time (new uploads first). You can turn it off any time; a video being made is stopped.`,
        confirmLabel: 'Turn on',
        cancelLabel: 'Cancel',
        icon: 'video',
      });
      if (!ok) return;
    }
    await act(st.enabled ? 'disable' : 'enable');
  };
  const retryOne = async (id) => { await act('retryOne', { id }); };
  const usePosterOne = async (id) => { await act('usePoster', { id }); };

  // poll: fast while the bulk job or auto-upload worker is running, slow otherwise, and only while the tab is visible
  const activeRef = useRef(false);
  activeRef.current = Boolean(st?.enabled) && (Boolean(st?.working) || (st?.pending || 0) > 0);
  useEffect(() => {
    if (!admin) return undefined;
    load();
    let t;
    const loop = () => {
      t = setTimeout(async () => { if (document.visibilityState === 'visible') await load(); loop(); }, activeRef.current ? 4000 : 15000);
    };
    loop();
    return () => clearTimeout(t);
  }, [admin]);

  if (!admin || (!st && !err)) return null;
  const on = Boolean(st?.enabled);
  const left = st ? st.pending : 0;
  const w = st?.working;
  const vault = st?.vault;
  const stageText = w
    ? (w.stage === 'download' ? `downloading ${w.pct || 0}%` : w.stage === 'ffmpeg' ? 'making frames' : w.stage === 'upload' ? 'uploading' : 'starting')
    : '';
  return (
    <section className="card-a m-storage m-vpreviews">
      <div className="ss-head">
        <div>
          <h2 className="vp-title">Video previews
            <InfoTip label="About video previews">The hover preview on the video progress bar. Off: nothing is made, for old or new videos (previews that already exist keep working). On: new uploads are made first, then every video that was left out, automatically on the server. Very short clips use their image preview, videos over {st?.maxMb || 500} MB can be made in your PC browser, and Private Vault videos are skipped.</InfoTip>
          </h2>
        </div>
      </div>
      <div className="ss-job" role="status">
        {st && (
          <>
            <div className="m-switch-row vp-switch">
              <div>
                <strong id="vp-switch-lbl">Make video previews</strong>
                <small>{on ? 'On: new videos first, then any left out, automatically.' : 'Off: nothing is made for old or new videos.'}</small>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={on}
                aria-labelledby="vp-switch-lbl"
                className={`lh-switch ${on ? 'on' : ''}`}
                disabled={busy}
                onClick={toggle}
              >
                <span className="lh-switch-thumb" aria-hidden="true" />
              </button>
            </div>

            <div className="ss-job-count"><b>{st.done.toLocaleString()} / {st.total.toLocaleString()}</b> done{st.failed ? ` · ${st.failed} failed` : ''}{st.tooBig ? ` · ${st.tooBig} skipped (over ${st.maxMb} MB)` : ''}{vault?.count ? ` · ${vault.count} in Private Vault skipped` : ''}</div>
            <Bar value={st.done} total={st.total} />
            <p className="hint">
              {!on
                ? (left > 0 ? `${plural(left, 'video')} have no preview. Turn the switch on to make them (existing previews keep working).` : 'Every video has its preview.')
                : w
                  ? `${w.auto ? 'Making the preview for new upload' : 'Making the preview for'} ${w.name || 'a video'} (${stageText}).`
                  : left > 0
                    ? `Waiting for the next video… ${plural(left, 'video')} left.`
                    : st.tooBig > 0
                      ? `All videos under ${st.maxMb} MB are done. Use your PC browser below for larger ones.`
                      : 'Every video has its preview. New uploads are made automatically.'}
            </p>
            {st.lastError && <p className="hint">Last problem: {st.lastError}</p>}
            {st.failed > 0 && (
              <div className="ss-job-btns">
                <button type="button" className="btn btn-ghost" disabled={busy || !on} title={!on ? 'Turn video previews on first' : undefined} onClick={() => act('retry')}>Try the failed ones again</button>
                <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => act('usePosterFailed')}>Use image preview for failed</button>
              </div>
            )}

            <Issues title="Failed" icon="alert" items={st.failedList} onRetry={retryOne} onUsePoster={usePosterOne} busy={busy} locked={!on} />
            <Issues title="Skipped" icon="skipFwd" items={st.skippedList} onBrowser={makeInBrowser} browserId={bId} browserPct={bPct} busy={busy} locked={!on} />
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