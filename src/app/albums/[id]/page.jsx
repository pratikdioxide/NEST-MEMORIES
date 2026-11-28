'use client';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import Icon from '../../../components/Icon';
import AlbumSkeleton from '../../../components/skeletons/AlbumSkeleton';
import PhotoImg from '../../../components/PhotoImg';
import PhotoGrid from '../../../components/PhotoGrid';
import LocationBadge from '../../../components/LocationBadge';
import { locationKey, locationLabel } from '../../../core/location.mjs';
import CommentBox from '../../../components/CommentBox';
import EventEditModal from '../../../components/EventEditModal';
import PhotoEditDialog from '../../../components/PhotoEditDialog';
import MoveDialog from '../../../components/MoveDialog';
import { CopyButton, DownloadButton, FavSelButton, ShareButtons, ZipButton } from '../../../components/PhotoActions';
import SelBar from '../../../components/SelBar';
import { FavStar } from '../../../components/FavButtons';
import { NestIllustration } from '../../../components/Illustrations';
import { OwnerBadge } from '../../../components/UserCircle';
import { useLibrary } from '../../../core/store';
import { useUI } from '../../../core/ui';
import { useSession } from '../../../core/session';
import { ownerOf } from '../../../core/users';
import { useRangeSelect } from '../../../core/useRangeSelect';
import { downloadZip } from '../../../core/zip';
import { fmtDate, fmtRange, plural } from '../../../core/utils';

export default function AlbumPage() {
  const { id } = useParams();
  const router = useRouter();
  const { albumMap, byAlbum, photoMap, sorted, ready, favAlbumIds, actions } = useLibrary();
  const me = useSession();
  const { openViewer, openUpload } = useUI();
  const album = albumMap.get(id);
  const [locationFilter, setLocationFilter] = useState('');
  const [editing, setEditing] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [sel, setSel] = useState(() => new Set());
  const [editor, setEditor] = useState(null);
  const [mover, setMover] = useState(null);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef(null);
  const popRef = useRef(null);
  useEffect(() => {
    if (!menu) return;
    const onDown = (e) => { if (!menuRef.current?.contains(e.target) && !popRef.current?.contains(e.target)) setMenu(false); };
    const onKey = (e) => { if (e.key === 'Escape') setMenu(false); };
    const close = (e) => {
      if (e.type === 'scroll' && e.target instanceof Node && popRef.current?.contains(e.target)) return;
      setMenu(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); window.removeEventListener('resize', close); window.removeEventListener('scroll', close, true); };
  }, [menu]);
  // Smart opener: the menu lives on <body> (so nothing can cover it), opens under the button, flips above if there is no room, and never leaves the screen.
  useLayoutEffect(() => {
    const pop = popRef.current, btn = menuRef.current?.querySelector('.amenu-btn');
    if (!menu || !pop || !btn) return;
    const b = btn.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
    const vw = document.documentElement.clientWidth, vh = window.innerHeight, pad = 10;
    const left = Math.max(pad, Math.min(b.left, vw - w - pad));
    const below = vh - b.bottom - pad, above = b.top - pad;
    const up = h > below && above > below;
    pop.style.left = `${left}px`;
    pop.style.top = up ? `${Math.max(pad, b.top - 8 - h)}px` : `${b.bottom + 8}px`;
    pop.style.maxHeight = `${Math.max(140, up ? above - 8 : below - 8)}px`;
    pop.style.transformOrigin = `${Math.max(0, b.left + b.width / 2 - left)}px ${up ? 'bottom' : 'top'}`;
  }, [menu, locationFilter]);
  const stop = () => { setSelecting(false); setSel(new Set()); range.forget(); };
  const orderIds = useMemo(() => (byAlbum.get(id) || []).filter((p) => !locationFilter || (locationFilter === '__unknown' ? !p.location : locationKey(p.location) === locationFilter)).map((p) => p.id), [byAlbum, id, locationFilter]);
  const range = useRangeSelect({ order: orderIds, sel, setSel, canPick: (pid) => { const ph = photoMap.get(pid); return Boolean(ph && (me?.role === 'admin' || ownerOf(ph) === me?.id)); } }); // Shift-click selects everything between two photos

  if (!album) {
    return ready ? (
      <div className="empty-page">
        <NestIllustration className="empty-art" />
        <h1>We couldn’t find that album</h1>
        <p>It may have been removed from Events.</p>
        <Link href="/events" className="btn btn-primary">Go to events</Link>
      </div>
    ) : <AlbumSkeleton />;
  }

  const photos = byAlbum.get(id) || [];
  const cover = photos.find((p) => p.id === album.cover) || photos[0];
  const videoCount = photos.filter((p) => p.kind === 'video').length;
  const imageCount = photos.length - videoCount;
  const countText = [imageCount > 0 && plural(imageCount, 'photo'), videoCount > 0 && plural(videoCount, 'video')].filter(Boolean).join(' · ');
  const i = sorted.findIndex((a) => a.id === id);
  const newer = i > 0 ? sorted[i - 1] : null;
  const older = i < sorted.length - 1 ? sorted[i + 1] : null;
  const locations = [...new Map(photos.filter((p) => p.location).map((p) => [locationKey(p.location), p.location])).entries()];
  const visiblePhotos = locationFilter ? photos.filter((p) => locationFilter === '__unknown' ? !p.location : locationKey(p.location) === locationFilter) : photos;
  const ids = visiblePhotos.map((p) => p.id);
  const isEvent = album.type === 'event';
  const isNewest = sorted.length > 0 && sorted[0].id === album.id;
  return (
    <div className="album">
      <div className="album-top">
        <Link href={isEvent ? '/events' : '/photos'} className="back"><Icon name="left" size={16} strokeWidth={2.4} />{isEvent ? 'Events' : 'All photos'}</Link>
        <span className={`album-kind ${isEvent ? 'ev' : 'dy'}`}><Icon name={isEvent ? 'sparkle' : 'calendar'} size={13} />{isEvent ? 'Event' : 'Random day'}</span>
      </div>

      <header className="album-head">
        <div className="album-info">
          <>
              <h1>{album.title}</h1>
              <div className="album-chips">
                <span className="chip"><Icon name="calendar" size={13} />{fmtRange(album.date, album.endDate)}</span>
                {imageCount > 0 && <span className="chip"><Icon name="image" size={13} />{plural(imageCount, 'photo')}</span>}
                {videoCount > 0 && <span className="chip"><Icon name="video" size={13} />{plural(videoCount, 'video')}</span>}
                {photos.length === 0 && <span className="chip"><Icon name="image" size={13} />{plural(0, 'photo')}</span>}
                {isNewest && <span className="chip chip-sun">Latest</span>}
                <OwnerBadge item={album} className="chip-owner" />
              </div>
              {album.description && <p className="album-desc">{album.description}</p>}
              <div className="album-actions">
                <button type="button" className="btn btn-primary" disabled={!visiblePhotos.length} onClick={() => openViewer(ids, 0, { albumId: id })}><Icon name="play" size={14} />Open gallery</button>
                <FavStar label id={id} on={favAlbumIds.has(id)} toggle={actions.toggleFavAlbum} className="btn btn-ghost" size={17} />
                <div className="amenu" ref={menuRef}>
                  <button type="button" className={`btn btn-ghost amenu-btn ${menu || selecting ? 'on' : ''}`} aria-haspopup="menu" aria-expanded={menu} aria-label="More actions" onClick={() => setMenu((o) => !o)}>
                    <Icon name="more" size={20} />
                  </button>
                  {menu && createPortal(
                    <div className="amenu-pop" role="menu" ref={popRef} style={{ width: 'min(340px, calc(100vw - 32px))' }}>
                      <button type="button" role="menuitem" className="amenu-item" onClick={() => { setMenu(false); openUpload({ albumId: id }); }}><Icon name="plus" size={18} strokeWidth={2.3} /><span>Add photos</span></button>
                      <button type="button" role="menuitem" className="amenu-item" disabled={!photos.length} onClick={() => { setMenu(false); downloadZip(album.title, photos.map((p) => ({ id: p.id, folder: '' }))); }}><Icon name="zip" size={17} /><span>Download all as zip</span></button>
                      <button type="button" role="menuitem" className="amenu-item" onClick={() => { setMenu(false); setEditing(true); }}><Icon name="edit" size={17} /><span>Edit {isEvent ? 'event' : 'day'}</span></button>
                      <button type="button" role="menuitem" className="amenu-item" disabled={!photos.length} onClick={() => { setMenu(false); if (selecting) stop(); else setSelecting(true); }}><Icon name={selecting ? 'close' : 'check'} size={17} strokeWidth={2.3} /><span>{selecting ? 'Done selecting' : 'Select photos'}</span></button>
                      <div role="separator" style={{ borderTop: '1px solid var(--line)', margin: '6px 0' }} />
                      <div role="none" style={{ padding: '6px 12px', minWidth: 0 }}>
                        <span className="lbl-t">Album location</span>
                        <LocationBadge location={album.location} />
                        {!album.location && <p className="hint">No album location selected.</p>}
                        <label className="lbl">Locations in this album
                          <select className="field" value={locationFilter} onChange={(e) => { setLocationFilter(e.target.value); setSel(new Set()); range.forget(); }}>
                            <option value="">All locations</option>
                            {locations.map(([key, loc]) => <option key={key} value={key}>{locationLabel(loc)}{loc.source === 'landmark' ? ' (suggested)' : ''}</option>)}
                            <option value="__unknown">No location found</option>
                          </select>
                        </label>
                        {locationFilter && <p className="hint" role="status">Showing {visiblePhotos.length} of {photos.length} items.</p>}
                      </div>
                      {(me?.role === 'admin' || ownerOf(album) === me?.id) && <button type="button" role="menuitem" className="amenu-item" onClick={() => { setMenu(false); setEditing(true); }}><Icon name="image" size={17} /><span>Choose album location from photos</span></button>}
                    </div>,
                    document.body,
                  )}
                </div>
              </div>
          </>
        </div>

        {cover && (
          <button type="button" className="album-cover" onClick={() => openViewer(photos.map((p) => p.id), photos.indexOf(cover), { albumId: id })} aria-label="Open cover photo">
            <FavStar inline id={id} on={favAlbumIds.has(id)} toggle={actions.toggleFavAlbum} className="on-cover" size={18} />
            <span className="ph"><PhotoImg photo={cover} full still eager badge="none" /></span>
            <figcaption><span>{fmtDate(album.date, false)}</span><span>{isEvent ? 'event' : 'day'}</span></figcaption>
          </button>
        )}
      </header>

      <div className="album-section-head">
        <h2>{isEvent ? 'The event' : 'The day'}</h2>
        <span style={{ color: 'var(--muted)', fontSize: 13 }}>{photos.length ? `${countText} · ${fmtDate(album.date)}` : ''}</span>
      </div>

      {photos.length ? (
        <>
          <PhotoGrid photos={visiblePhotos} onOpen={(n) => openViewer(ids, n, { albumId: id })} selecting={selecting} selected={sel} onSelect={(ph) => { setSelecting(true); setSel(new Set([ph.id])); }} onEdit={(ph) => setEditor([ph.id])} onMove={(ph) => setMover([ph.id])} onToggle={(pid, shift) => { const ph = photoMap.get(pid); if (ph && (me?.role === 'admin' || ownerOf(ph) === me?.id)) range.pick(pid, shift); }} />
        </>
      ) : (
        <div className="empty-inline"><NestIllustration className="empty-art sm" /><p>No photos here yet.</p><button type="button" className="btn btn-primary btn-sm" onClick={() => openUpload({ albumId: id })}>Add photos</button></div>
      )}

      <section className="album-comments card-c" id="comments">
        <h2>{isEvent ? 'Event comments' : 'Group comments'}</h2>
        <CommentBox targetType="album" targetId={id} placeholder={`Comment on ${album.title}`} />
      </section>

      {selecting && (
        <SelBar
          count={sel.size}
          allOn={sel.size > 0}
          onToggleAll={() => setSel(sel.size ? new Set() : new Set(visiblePhotos.filter((x) => me?.role === 'admin' || ownerOf(x) === me?.id).map((x) => x.id)))}
          onClose={stop}
          primary={<>
            <button type="button" className="btn btn-primary btn-sm" disabled={!sel.size} onClick={() => setMover([...sel])}><Icon name="folder" size={15} />Move to…</button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={!sel.size} onClick={() => setEditor([...sel])}><Icon name="calendar" size={15} />Date &amp; circles</button>
            <FavSelButton photos={photos.filter((x) => sel.has(x.id))} />
            <DownloadButton photos={photos.filter((x) => sel.has(x.id))} />
          </>}
          more={<>
            <ShareButtons photos={photos.filter((x) => sel.has(x.id))} onDone={stop} />
            <ZipButton photos={photos.filter((x) => sel.has(x.id))} name={album.title} />
            {sel.size === 1 && <CopyButton photo={photos.find((x) => sel.has(x.id))} />}
            <button type="button" className="btn btn-ghost btn-sm selbar-danger" disabled={!sel.size} onClick={() => { if (window.confirm(`Delete ${plural(sel.size, 'photo')}?`)) { actions.deletePhotos([...sel]); stop(); } }}><Icon name="trash" size={15} />Delete</button>
          </>}
        />
      )}
      {editor && <PhotoEditDialog ids={editor} onClose={() => setEditor(null)} onDone={stop} />}
      {mover && <MoveDialog ids={mover} onClose={() => setMover(null)} onDone={stop} />}

      {editing && <EventEditModal album={album} count={photos.length} showKind onClose={() => setEditing(false)} onDeleted={() => router.push('/events')} />}

      <nav className="album-pager" aria-label="Neighbouring albums">
        {newer ? <Link href={`/albums/${newer.id}`} className="pager-link"><Icon name="left" size={17} strokeWidth={2.4} /><span><small>Newer</small>{newer.title}</span></Link> : <span />}
        {older ? <Link href={`/albums/${older.id}`} className="pager-link right"><span><small>Older</small>{older.title}</span><Icon name="right" size={17} strokeWidth={2.4} /></Link> : <span />}
      </nav>
    </div>
  );
}