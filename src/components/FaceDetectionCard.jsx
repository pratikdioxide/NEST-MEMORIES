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

  const { enabled, progress, eligibleCount, scannedCount, loaded, actions } = faces;
  const remaining = Math.max(0, eligibleCount - scannedCount);
  const modeLabel = progress.source === 'server'
    ? (progress.workerLabel ? `Server-side (${progress.workerLabel})` : 'Server-side')
    : progress.source === 'browser'
      ? 'Browser fallback (servers offline)'
      : 'Server-first (browser fallback if offline)';

  const toggle = () => {
    if (enabled) actions.pause();
    else actions.start();
  };

  return (
    <section className="card-a m-storage m-vpreviews">
      <div className="ss-head">
        <div>
          <h2 className="vp-title">
            Face detection
            <InfoTip label="About face detection">
              Finds and groups faces for your Circles automatically whenever new photos or videos are added.
              Scanning runs on your server first (with Render failover). Your browser is used as a fallback only when all servers are offline.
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
                ? 'On: new uploads start scanning automatically.'
                : 'Off: automatic scanning is paused for new and waiting photos.'}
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
          <b>{scannedCount.toLocaleString()} / {eligibleCount.toLocaleString()}</b> scanned
          {' · '}
          <span>{modeLabel}</span>
        </div>
        <Bar value={scannedCount} total={eligibleCount} />

        <p className="hint">
          {!loaded
            ? 'Loading face scan status…'
            : !enabled
              ? (remaining > 0
                ? `${plural(remaining, 'photo')} waiting. Turn this on to scan automatically.`
                : 'All current photos are scanned. Turn on to scan future uploads automatically.')
              : progress.loadingModels
                ? 'All servers were unreachable — loading browser fallback models…'
                : progress.running
                  ? (progress.source === 'browser'
                    ? `Scanning in browser fallback… ${plural(remaining, 'photo')} left.`
                    : `Scanning on ${progress.workerLabel || 'server'}… ${plural(remaining, 'photo')} left.`)
                  : remaining > 0
                    ? `Ready · ${plural(remaining, 'photo')} queued for automatic scanning.`
                    : 'Every photo is scanned. New uploads start automatically.'}
        </p>

        {progress.error && <p className="hint">{progress.error}</p>}

        {enabled && remaining > 0 && !progress.running && (
          <div className="ss-job-btns">
            <button type="button" className="btn btn-ghost btn-sm" onClick={actions.rescan}>
              <Icon name="refresh" size={14} />Scan now
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
