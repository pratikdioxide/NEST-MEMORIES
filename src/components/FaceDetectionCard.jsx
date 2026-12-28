'use client';
import Icon from './Icon';
import InfoTip from './InfoTip';
import { useFaces } from '../core/faces';
import { plural } from '../core/utils';

function Bar({ value, total }) {
  const pct = total > 0 ? Math.max(value > 0 ? 2 : 0, Math.round((value / total) * 100)) : 0;
  return <span className="ss-bar" aria-hidden="true"><i style={{ width: `${pct}%` }} /></span>;
}

/* Settings -> Storage -> Auto face detection (available to all users).
   Server-side first (with Render failover), falling back to this browser only if all servers are offline. */
export default function FaceDetectionCard() {
  const faces = useFaces();
  if (!faces) return null;

  const { enabled, progress, pendingCount, batchTotal, batchDone, loaded, actions } = faces;
  const hasBatch = pendingCount > 0 || batchTotal > 0;
  const barVal = hasBatch ? batchDone : (loaded ? 1 : 0);
  const barTot = hasBatch ? Math.max(1, batchTotal) : 1;
  const modeLabel = progress.source === 'server'
    ? (progress.workerLabel ? `Server (${progress.workerLabel})` : 'Server')
    : progress.source === 'connecting'
      ? 'Connecting…'
      : progress.source === 'offline'
        ? 'Server offline'
        : 'Server only';

  const toggle = () => {
    if (enabled) actions.pause();
    else actions.start();
  };

  return (
    <section className="card-a m-storage m-vpreviews">
      <div className="ss-head">
        <div>
          <h2 className="vp-title">
            Face detection for Circles
            <InfoTip label="About face detection">
              Finds and groups faces for your Circles automatically whenever new photos or videos are uploaded.
              Runs strictly on your server (with automatic Render failover).
            </InfoTip>
          </h2>
        </div>
      </div>

      <div className="ss-job" role="status">
        <div className="m-switch-row vp-switch">
          <div>
            <strong id="fd-switch-lbl">Auto face detection</strong>
            <small>
              {enabled
                ? 'On: newly uploaded items scan on server automatically.'
                : 'Off: automatic server scanning is paused for new uploads.'}
            </small>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-labelledby="fd-switch-lbl"
            className={`lh-switch ${enabled ? 'on' : ''}`}
            disabled={!loaded}
            onClick={toggle}
          >
            <span className="lh-switch-thumb" aria-hidden="true" />
          </button>
        </div>

        <div className="ss-job-count">
          {!loaded ? (
            <span>Checking new uploads…</span>
          ) : hasBatch ? (
            <>
              <b>{batchDone.toLocaleString()} / {batchTotal.toLocaleString()}</b> new
              {' · '}
              <span>{modeLabel}</span>
            </>
          ) : (
            <>
              <b>0 / 0</b> new
              {' · '}
              <span>{modeLabel}</span>
            </>
          )}
        </div>
        <Bar value={barVal} total={barTot} />

        <p className="hint">
          {!loaded
            ? 'Checking for newly uploaded items…'
            : !enabled
              ? (pendingCount > 0
                ? `${plural(pendingCount, 'new item')} waiting. Turn on to scan on server.`
                : 'No new items waiting.')
              : progress.running
                ? progress.source === 'connecting'
                  ? `Connecting to server… ${batchDone} / ${batchTotal} new done.`
                  : `Scanning on ${progress.workerLabel || 'server'}… ${batchDone} / ${batchTotal} new done.`
                : progress.source === 'offline'
                  ? 'Retrying automatically every 30s while waiting for server.'
                  : pendingCount > 0
                    ? `Queued · ${batchDone} / ${batchTotal} new done.`
                    : 'All caught up. Newly uploaded items start automatically.'}
        </p>

        {progress.error && <p className="hint">{progress.error}</p>}

        {enabled && pendingCount > 0 && !progress.running && (
          <div className="ss-job-btns">
            <button type="button" className="btn btn-ghost btn-sm" onClick={actions.rescan}>
              <Icon name="refresh" size={14} />Retry on server
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
