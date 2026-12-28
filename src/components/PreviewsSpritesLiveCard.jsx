'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import InfoTip from './InfoTip';
import { useSession } from '../core/session';
import { isAdmin } from '../core/users';
import { processOfflineQueueItem } from '../core/offlineMediaBuilder';

function Bar({ value, total, live = false, indeterminate = false }) {
  const pct = total > 0 ? Math.min(100, Math.max(value > 0 ? 2 : 0, Math.round((value / total) * 100))) : 0;
  return (
    <span className={`ss-bar ${live ? 'is-live' : ''} ${indeterminate ? 'is-indeterminate' : ''}`} aria-hidden="true">
      <i style={indeterminate ? undefined : { width: `${pct}%` }} />
    </span>
  );
}

function GlowDot({ state, size = 'sm' }) {
  const cls = state === 'ok' ? 'is-ok' : state === 'bad' ? 'is-bad' : state === 'warn' ? 'is-warn' : '';
  return <span className={`cs-dot ${cls} ${size}`.trim()} aria-hidden="true" />;
}

/* Settings -> Storage -> Live Previews & Sprites (admin only).
   Moved from /settings/cloud so Storage owns preview generation (Render live progress + 1-by-1 browser fallback). */
export default function PreviewsSpritesLiveCard() {
  const me = useSession();
  const admin = isAdmin(me);
  const [st, setSt] = useState(null);
  const [queueCount, setQueueCount] = useState(0);
  const [queueItems, setQueueItems] = useState([]);
  const [autoOffline, setAutoOffline] = useState(true);
  const [qRunning, setQRunning] = useState(false);
  const [qDone, setQDone] = useState(0);
  const [qTotal, setQTotal] = useState(0);
  const [qCurrent, setQCurrent] = useState(null);
  const [qFailed, setQFailed] = useState([]);
  const [qNote, setQNote] = useState('');

  const activeRef = useRef(false);
  const qAbortRef = useRef(null);
  const qRunningRef = useRef(false);
  const qTriedRef = useRef(new Set());
  const qUserPausedRef = useRef(false);

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/worker/status', { cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (r.ok) setSt(j);
    } catch { /* ignore transient poll errors */ }
  }, []);

  const loadQueue = useCallback(async () => {
    try {
      const r = await fetch('/api/worker/browser-queue', { cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return null;
      setQueueCount(Number(j.count) || 0);
      setQueueItems(Array.isArray(j.items) ? j.items : []);
      if (j.renderWorker) {
        setSt((prev) => (prev ? { ...prev, renderWorker: j.renderWorker, renderWorkerConfigured: j.renderWorker.configured } : prev));
      }
      return j;
    } catch {
      return null;
    }
  }, []);

  const stopQueue = useCallback((manual = false) => {
    if (manual) qUserPausedRef.current = true;
    qAbortRef.current?.abort();
    qAbortRef.current = null;
    qRunningRef.current = false;
    setQRunning(false);
    setQCurrent(null);
    if (manual) setQNote('Paused. Click Resume to continue building previews & sprites.');
  }, []);

  const runQueueLoop = useCallback(async () => {
    if (qRunningRef.current) return;
    qRunningRef.current = true;
    qUserPausedRef.current = false;
    setQRunning(true);
    setQNote('');
    const ac = new AbortController();
    qAbortRef.current = ac;

    try {
      let processed = 0;
      let totalExpected = 0;
      while (!ac.signal.aborted) {
        const data = await loadQueue();
        if (ac.signal.aborted) break;
        if (!data || data.renderWorker?.online) {
          setQNote(data?.renderWorker?.online ? 'Render is back ONLINE — handed back to Render automatically.' : '');
          break;
        }
        const pending = (data.items || []).filter((x) => !qTriedRef.current.has(x.id));
        if (!pending.length) {
          if (processed > 0) setQNote('All pending Backblaze B2 previews & sprites are done.');
          break;
        }
        if (!totalExpected) totalExpected = processed + Number(data.count || pending.length);
        setQTotal(Math.max(totalExpected, processed + pending.length));

        const item = pending[0];
        qTriedRef.current.add(item.id);
        setQCurrent({ name: item.name, kind: item.kind, stage: 'starting', pct: 0 });
        try {
          await processOfflineQueueItem(item, {
            signal: ac.signal,
            onStage: ({ stage, pct }) => {
              if (!ac.signal.aborted) setQCurrent({ name: item.name, kind: item.kind, stage, pct });
            },
          });
          processed += 1;
          setQDone((d) => d + 1);
        } catch (e) {
          if (e?.name === 'AbortError') break;
          if (e?.status === 409 && e?.reason === 'render-online') {
            setQNote('Render came back ONLINE — handed back to Render automatically.');
            break;
          }
          setQFailed((prev) => [{ name: item.name, error: String(e?.message || 'Failed').slice(0, 120) }, ...prev].slice(0, 6));
        }
      }
    } finally {
      qRunningRef.current = false;
      qAbortRef.current = null;
      setQRunning(false);
      setQCurrent(null);
      await loadQueue();
      await load();
    }
  }, [load, loadQueue]);

  const previewsMeta = st?.previews || null;
  activeRef.current = Boolean(st?.busy)
    || qRunning
    || (previewsMeta?.b2Waiting || 0) > 0
    || queueCount > 0;

  useEffect(() => {
    if (!admin) return undefined;
    load();
    loadQueue();
    let t;
    const loop = () => {
      t = setTimeout(async () => {
        if (document.visibilityState === 'visible') {
          await load();
          if (!qRunningRef.current) await loadQueue();
        }
        loop();
      }, activeRef.current ? 3000 : 15000);
    };
    loop();
    return () => {
      clearTimeout(t);
      qAbortRef.current?.abort();
    };
  }, [admin, load, loadQueue]);

  useEffect(() => {
    if (!admin || !st?.b2?.configured || !autoOffline || qUserPausedRef.current) return;
    const rw = st?.renderWorker;
    if (!rw) return;
    if (rw.online) {
      if (qRunningRef.current) stopQueue(false);
      return;
    }
    const hasUntried = queueItems.some((x) => !qTriedRef.current.has(x.id));
    if (!qRunningRef.current && hasUntried) {
      runQueueLoop();
    }
  }, [admin, autoOffline, queueItems, runQueueLoop, st?.b2?.configured, st?.renderWorker, stopQueue]);

  if (!admin) return null;

  if (!st) {
    return (
      <section className="card-a m-storage m-vpreviews" aria-busy="true">
        <div className="ss-head">
          <div>
            <h2 className="vp-title">Previews &amp; Sprites</h2>
          </div>
        </div>
        <div className="ss-job">
          <span className="sk-bar" style={{ width: '48%', height: 14, display: 'block' }} />
          <span className="sk-bar" style={{ width: '100%', height: 8, display: 'block', marginTop: 10, borderRadius: 999 }} />
        </div>
      </section>
    );
  }

  const b2Configured = Boolean(st?.b2?.configured);
  const rw = st?.renderWorker || null;
  const renderIsOffline = Boolean(rw && !rw.online);
  const pv = st?.previews || { b2Total: 0, b2Done: 0, b2Waiting: queueCount, needsThumb: 0, needsSprites: 0 };
  const wJobs = st?.workerJobs || {};
  const renderActiveJob = wJobs.sprite
    ? { ...wJobs.sprite, label: '5×5 sprites' }
    : wJobs.thumb
      ? { ...wJobs.thumb, label: 'preview' }
      : wJobs.sync
        ? { ...wJobs.sync, label: `sync ${wJobs.sync.dir || ''}`.trim() }
        : (st?.busy && st?.current ? { ...st.current, label: 'processing' } : null);

  const showOfflineBox = b2Configured && (renderIsOffline || queueCount > 0 || qRunning);
  const showLiveBox = showOfflineBox || Boolean(renderActiveJob) || (b2Configured && pv.b2Total > 0);
  if (!showLiveBox) return null;

  const waitingTotal = Math.max(pv.b2Waiting || 0, queueCount || 0);
  const totalItems = Math.max(pv.b2Total || 0, pv.b2Done + waitingTotal, qTotal, qDone + queueCount);
  const doneItems = renderIsOffline ? qDone : Math.max(0, totalItems - waitingTotal);
  const renderIsLive = !renderIsOffline && (Boolean(renderActiveJob) || waitingTotal > 0);

  const activeBarLive = qRunning || Boolean(renderActiveJob);
  const activeBarIndeterminate = !qRunning && !renderIsOffline && waitingTotal > 0 && (!renderActiveJob || !(Number(renderActiveJob.pct) > 0));
  const barValue = qRunning
    ? (qCurrent ? qCurrent.pct : qDone)
    : (renderActiveJob && Number(renderActiveJob.pct) > 0
      ? Number(renderActiveJob.pct)
      : doneItems);
  const barTotal = qRunning
    ? (qCurrent ? 100 : Math.max(1, totalItems))
    : (renderActiveJob && Number(renderActiveJob.pct) > 0 ? 100 : Math.max(1, totalItems));

  const breakdownParts = [];
  if (pv.needsThumb > 0) breakdownParts.push(`${pv.needsThumb} preview${pv.needsThumb === 1 ? '' : 's'}`);
  if (pv.needsSprites > 0) breakdownParts.push(`${pv.needsSprites} sprite${pv.needsSprites === 1 ? '' : 's'}`);

  const dotState = qRunning || renderActiveJob ? 'warn' : renderIsOffline ? 'bad' : 'ok';
  const statusHeading = qRunning
    ? 'Building 1 by 1 in browser'
    : renderIsOffline
      ? 'Render OFF — browser queue ready'
      : renderActiveJob
        ? `Building on Render — ${renderActiveJob.label}`
        : waitingTotal > 0
          ? 'Render ON — processing queue'
          : 'All previews & sprites ready';

  return (
    <section className="card-a m-storage m-vpreviews" aria-labelledby="ps-live-title">
      <div className="ss-head">
        <div>
          <h2 id="ps-live-title" className="vp-title">
            Previews &amp; Sprites
            <InfoTip label="About previews and sprites">
              Runs live on your Render worker automatically. When all Render servers are offline, this browser can build waiting Backblaze B2 previews and 5×5 hover sprites one by one.
            </InfoTip>
          </h2>
        </div>
        <div className="cs-offline-acts">
          <label className="hint" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer', margin: 0 }}>
            <input
              type="checkbox"
              checked={autoOffline}
              onChange={(e) => {
                setAutoOffline(e.target.checked);
                if (!e.target.checked && qRunning) stopQueue(true);
              }}
            />
            Auto when Render OFF
          </label>
          {qRunning ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => stopQueue(true)}>
              <Icon name="pause" size={13} strokeWidth={2.3} />Pause
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={!renderIsOffline || queueCount === 0}
              title={!renderIsOffline ? 'Render is online and handles previews automatically' : undefined}
              onClick={() => {
                qTriedRef.current.clear();
                setQFailed([]);
                setQDone(0);
                setQTotal(queueCount);
                runQueueLoop();
              }}
            >
              <Icon name="play" size={13} strokeWidth={2.3} />{qDone > 0 ? 'Resume' : 'Start now'}
            </button>
          )}
        </div>
      </div>

      <div className="ss-job" role="status">
        <div className="cs-node-top">
          <div className="cs-node-title">
            <GlowDot state={dotState} size="sm" />
            <strong>{statusHeading}</strong>
          </div>
          <span className="cs-usage-val">
            <b>{doneItems.toLocaleString()} / {Math.max(1, totalItems).toLocaleString()}</b> {renderIsOffline ? 'built' : 'ready'}
          </span>
        </div>

        <Bar
          value={barValue}
          total={barTotal}
          live={activeBarLive || renderIsLive}
          indeterminate={activeBarIndeterminate}
        />

        <div className="cs-offline-cur">
          {qCurrent ? (
            <>
              <strong title={qCurrent.name}>{qCurrent.name}</strong>
              <span>{qCurrent.stage} · {qCurrent.pct}%</span>
            </>
          ) : !renderIsOffline && renderActiveJob ? (
            <>
              <strong title={renderActiveJob.name || renderActiveJob.id}>{renderActiveJob.name || renderActiveJob.id}</strong>
              <span>{renderActiveJob.stage || 'working'}{Number(renderActiveJob.pct) > 0 ? ` · ${renderActiveJob.pct}%` : '…'}</span>
            </>
          ) : (
            <span>
              {waitingTotal > 0
                ? `${waitingTotal} B2 item${waitingTotal === 1 ? '' : 's'} waiting${breakdownParts.length ? ` (${breakdownParts.join(', ')})` : ''}`
                : 'Every Backblaze B2 item already has its preview and 5×5 hover sprites.'}
            </span>
          )}
        </div>
        {qNote && <p className="hint">{qNote}</p>}
        {qFailed.length > 0 && (
          <p className="hint">Last browser build issue ({qFailed[0].name}): {qFailed[0].error}</p>
        )}
      </div>
    </section>
  );
}
