'use client';
import Icon from './Icon';
import PhotoImg from './PhotoImg';
import { FavHeart } from './FavButtons';
import Windowed, { chunk } from './Windowed';
import { useLibrary } from '../core/store';
import { useQuickMenu, QuickMenu } from './QuickMenu';

const PER_BLOCK = 40; // tiles per block; blocks far off screen are emptied (see Windowed)

export default function PhotoGrid({ photos, onOpen, selecting = false, selected, onToggle, onSelect, onEdit, onMove, compact = false, extra, removeAction }) {
  const { commentCount, favPhotoIds, actions } = useLibrary();
  const qm = useQuickMenu();
  return (
    <>
      {chunk(photos, PER_BLOCK).map((part, bi) => (
        <Windowed key={bi} initial={bi === 0} estimate={Math.ceil(part.length / (compact ? 5 : 3)) * (compact ? 200 : 300)}>
          <div className={`masonry ${compact ? 'masonry-sm' : ''}`}>
            {part.map((p, k) => {
              const i = bi * PER_BLOCK + k;
              const n = commentCount.get('photo:' + p.id) || 0;
              const on = selected?.has(p.id);
              return (
                <button key={p.id} type="button" className={`tile t${i % 5} ${on ? 'is-selected' : ''} ${qm.menu?.photo.id === p.id ? 'is-held' : ''}`}
                  {...qm.bind(p, { disabled: selecting })}
                  style={{ aspectRatio: `${p.w} / ${p.h}` }}
                  onClick={(e) => (selecting ? onToggle(p.id, e.shiftKey) : onOpen(i))}
                  aria-pressed={selecting ? !!on : undefined}
                  aria-label={selecting ? `Select photo ${p.caption || i + 1}` : `Open photo ${p.caption || i + 1}`}>
                  <PhotoImg photo={p} />
                  {extra?.(p)}
                  <FavHeart inline id={p.id} on={favPhotoIds.has(p.id)} toggle={actions.toggleFavPhoto} className="on-tile" />
                  {n > 0 && !selecting && <span className="tile-badge"><Icon name="chat" size={13} strokeWidth={2.6} />{n}</span>}
                  {selecting && <span className="tile-check">{on && <Icon name="check" size={16} strokeWidth={3.4} />}</span>}
                </button>
              );
            })}
          </div>
        </Windowed>
      ))}
      {qm.menu && <QuickMenu menu={qm.menu} onClose={qm.close} onSelect={onSelect} onEdit={onEdit} onMove={onMove} removeAction={removeAction} />}
    </>
  );
}