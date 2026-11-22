'use client';
import { useMemo } from 'react';
import Icon from './Icon';
import PhotoImg from './PhotoImg';
import { useLibrary } from '../core/store';
import { CIRCLE_COLORS } from './CircleDialog';

/* "Show in circles": All is always on and cannot be turned off (everything shows in All, whichever circles it is also in).
   `on`     circles it is in
   `mixed`  circles only some of the chosen photos are in (a click makes it all of them)
   `locked` circles it is in through its event or its owner, so they can't be removed here */
export default function CirclePicker({ circles, on, mixed, locked, onToggle, label = 'Show in circles', note }) {
  const { photos, photoCircles } = useLibrary();
  /* up to 3 of the newest pictures in each circle, shown tiny on its chip */
  const previews = useMemo(() => {
    const by = new Map();
    for (const p of photos) {
      if (p.kind === 'video' && !p.thumb) continue;
      for (const id of photoCircles.get(p.id) || []) { if (!by.has(id)) by.set(id, []); by.get(id).push(p); }
    }
    for (const [id, list] of by) by.set(id, list.sort((a, b) => b.takenAt.localeCompare(a.takenAt)).slice(0, 3));
    return by;
  }, [photos, photoCircles]);
  const none = new Set();
  const m = mixed || none;
  const l = locked || none;
  return (
    <div className="cpick">
      <div className="cpick-head"><strong>{label}</strong></div>
      <div className="cpick-chips" role="group" aria-label={label}>
        <span className="cpick-chip on all" role="checkbox" aria-checked="true" aria-disabled="true" title="Everything always shows in All. This can’t be turned off.">
          <Icon name="lock" size={13} strokeWidth={2.4} />All
        </span>
        {circles.map((c) => {
          const isLocked = l.has(c.id);
          const isOn = isLocked || on.has(c.id);
          const isMixed = !isOn && m.has(c.id);
          return (
            <button key={c.id} type="button" role="checkbox" aria-checked={isMixed ? 'mixed' : isOn} disabled={isLocked}
              className={`cpick-chip ${isOn ? 'on' : ''} ${isMixed ? 'mixed' : ''}`} style={{ '--c': CIRCLE_COLORS[c.tint % CIRCLE_COLORS.length] }}
              title={isLocked ? 'It is in this circle through its event' : undefined}
              onClick={() => onToggle(c.id)}>
              <i aria-hidden="true" />{c.name}
              {(previews.get(c.id) || []).length > 0 && <span className="cpick-prev" aria-hidden="true">{previews.get(c.id).map((p) => <span key={p.id}><PhotoImg photo={p} /></span>)}</span>}
              {isOn && <Icon name="check" size={13} strokeWidth={3} />}
            </button>
          );
        })}
      </div>
      <p className="hint cpick-note">{note || 'Everything always shows in All. Pick other circles to show it there too.'}</p>
    </div>
  );
}
