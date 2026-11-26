'use client';
import { useMemo } from 'react';
import Icon from './Icon';
import UserCircle from './UserCircle';
import { circleVars } from '../core/circleColors';
import { useLibrary } from '../core/store';
import { useProfiles } from '../core/profiles';
import { useSession } from '../core/session';
import { USER_LIST, isAdmin, ownerOf } from '../core/users';
import { plural } from '../core/utils';

/* 1.4 GB, 320 MB, 12 KB */
export function fmtBytes(n) {
  const b = Number(n) || 0;
  if (b < 1024) return `${b} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = b / 1024, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

function Bar({ value, total, style }) {
  const pct = total > 0 ? Math.max(value > 0 ? 2 : 0, Math.round((value / total) * 100)) : 0;
  return <span className="ss-bar" aria-hidden="true"><i style={{ width: `${pct}%`, ...style }} /></span>;
}

/* Settings card: how much space the nest uses (per person, per circle) and how many photos still have no preview image.
   Everything is worked out in the browser from the library that is already loaded, so it costs no extra request. */
export default function StorageStats() {
  const { photos, circles, ashishCircles, photoCircles } = useLibrary();
  const me = useSession();
  const { get } = useProfiles();
  const admin = isAdmin(me);

  const s = useMemo(() => {
    let total = 0, videos = 0, images = 0, videoBytes = 0;
    const byUser = new Map();
    const byCircle = new Map();
    let noCircle = { bytes: 0, count: 0 };
    let noThumbVideos = 0, noThumbImages = 0, noThumbBytes = 0;

    for (const p of photos) {
      const size = Number(p.size) || 0;
      total += size;
      if (p.kind === 'video') { videos += 1; videoBytes += size; } else images += 1;

      const o = ownerOf(p);
      const u = byUser.get(o) || { bytes: 0, count: 0 };
      u.bytes += size; u.count += 1; byUser.set(o, u);

      const set = photoCircles.get(p.id);
      if (set && set.size) {
        for (const id of set) {
          const c = byCircle.get(id) || { bytes: 0, count: 0 };
          c.bytes += size; c.count += 1; byCircle.set(id, c);
        }
      } else { noCircle.bytes += size; noCircle.count += 1; }

      if (!p.thumb) {
        if (p.kind === 'video') noThumbVideos += 1; else noThumbImages += 1;
        noThumbBytes += size;
      }
    }
    return { total, videos, images, videoBytes, byUser, byCircle, noCircle, noThumbVideos, noThumbImages, noThumbBytes };
  }, [photos, photoCircles]);

  const allCircles = useMemo(() => {
    const seen = new Set();
    return [...circles, ...(admin ? ashishCircles || [] : [])].filter((c) => (seen.has(c.id) ? false : seen.add(c.id)));
  }, [circles, ashishCircles, admin]);

  const circleRows = allCircles
    .map((c) => ({ c, ...(s.byCircle.get(c.id) || { bytes: 0, count: 0 }) }))
    .sort((a, b) => b.bytes - a.bytes);
  const people = (admin ? USER_LIST : USER_LIST.filter((u) => u.id === me.id))
    .map((u) => ({ u, ...(s.byUser.get(u.id) || { bytes: 0, count: 0 }) }))
    .sort((a, b) => b.bytes - a.bytes);
  const noThumb = s.noThumbVideos + s.noThumbImages;

  return (
    <section className="card-a m-storage">
      <div className="ss-head">
        <div>
          <h2>Storage</h2>
          <p className="card-sub">Space used by the originals in your nest. Previews are tiny and not counted.</p>
        </div>
        <div className="ss-total" aria-label="Total size">
          <b>{fmtBytes(s.total)}</b>
          <span>{plural(photos.length, 'item')}</span>
        </div>
      </div>

      <dl className="ss-kpis">
        <div><dt>Photos</dt><dd>{s.images.toLocaleString()}</dd></div>
        <div><dt>Videos</dt><dd>{s.videos.toLocaleString()}<small>{s.videos ? ` · ${fmtBytes(s.videoBytes)}` : ''}</small></dd></div>
        <div className={noThumb ? 'warn' : ''}><dt>Need a preview</dt><dd>{noThumb.toLocaleString()}</dd></div>
      </dl>

      <div className={`ss-thumbs ${noThumb ? 'todo' : 'done'}`} role="status">
        <Icon name={noThumb ? 'refresh' : 'check'} size={16} strokeWidth={2.3} />
        <p>
          {noThumb === 0 && 'Every photo and video has its preview image.'}
          {noThumb > 0 && s.noThumbVideos > 0 && `${plural(s.noThumbVideos, 'video')} still ${s.noThumbVideos === 1 ? 'needs' : 'need'} a preview. They are made quietly in the background while the app is open and you are not busy. `}
          {s.noThumbImages > 0 && `${plural(s.noThumbImages, 'photo')} ${s.noThumbImages === 1 ? 'has' : 'have'} none (usually a format the browser can’t read, like HEIC); ${s.noThumbImages === 1 ? 'it' : 'they'} will load at full size.`}
        </p>
      </div>

      <h3 className="ss-h">By person</h3>
      <ul className="ss-list">
        {people.map(({ u, bytes, count }) => (
          <li key={u.id}>
            <UserCircle user={u.id} size="xs" />
            <span className="ss-name">{get(u.id).name}</span>
            <Bar value={bytes} total={s.total} />
            <span className="ss-val"><b>{fmtBytes(bytes)}</b><small>{plural(count, 'item')}</small></span>
          </li>
        ))}
      </ul>

      <h3 className="ss-h">By circle</h3>
      {circleRows.length === 0 && s.noCircle.count === 0 ? (
        <p className="hint">No circles yet.</p>
      ) : (
        <ul className="ss-list">
          {circleRows.map(({ c, bytes, count }) => (
            <li key={c.id}>
              {c.icon
                ? <span className="ss-av" style={circleVars(c)} aria-hidden="true"><img src={c.icon} alt="" draggable={false} /></span>
                : <span className="ss-dot" style={circleVars(c)} aria-hidden="true" />}
              <span className="ss-name">{c.name || 'Circle'}</span>
              <Bar value={bytes} total={s.total} style={circleVars(c)} />
              <span className="ss-val"><b>{fmtBytes(bytes)}</b><small>{plural(count, 'item')}</small></span>
            </li>
          ))}
          {s.noCircle.count > 0 && (
            <li>
              <span className="ss-dot none" aria-hidden="true" />
              <span className="ss-name">No circle</span>
              <Bar value={s.noCircle.bytes} total={s.total} />
              <span className="ss-val"><b>{fmtBytes(s.noCircle.bytes)}</b><small>{plural(s.noCircle.count, 'item')}</small></span>
            </li>
          )}
        </ul>
      )}
      <p className="hint" style={{ marginTop: 10 }}>A photo in two circles counts in both, so circle sizes can add up to more than the total.</p>
    </section>
  );
}