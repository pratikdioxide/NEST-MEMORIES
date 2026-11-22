'use client';
import Icon from './Icon';
import PhotoImg from './PhotoImg';
import { useLibrary } from '../core/store';
import { fmtDur } from '../core/utils';

export default function PhotoGrid({ photos, onOpen, selecting = false, selected, onToggle }) {
  const { commentCount } = useLibrary();
  return (
    <div className="masonry">
      {photos.map((p, i) => {
        const n = commentCount.get('photo:' + p.id) || 0;
        const on = selected?.has(p.id);
        return (
          <button key={p.id} type="button" className={`tile t${i % 5} ${on ? 'is-selected' : ''}`}
            style={{ aspectRatio: `${p.w} / ${p.h}` }}
            onClick={() => (selecting ? onToggle(p.id) : onOpen(i))}
            aria-pressed={selecting ? !!on : undefined}
            aria-label={selecting ? `Select photo ${p.caption || i + 1}` : `Open photo ${p.caption || i + 1}`}>
            <PhotoImg photo={p} />
            {p.kind === 'video' && <span className="vid-badge" aria-label="Video"><Icon name="play" size={12} />{fmtDur(p.duration)}</span>}
            {n > 0 && !selecting && <span className="tile-badge"><Icon name="chat" size={13} strokeWidth={2.6} />{n}</span>}
            {selecting && <span className="tile-check">{on && <Icon name="check" size={16} strokeWidth={3.4} />}</span>}
          </button>
        );
      })}
    </div>
  );
}
