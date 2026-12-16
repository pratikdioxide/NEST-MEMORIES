'use client';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import Icon from '../../../components/Icon';
import AlbumSkeleton from '../../../components/skeletons/AlbumSkeleton';
import PhotoGrid from '../../../components/PhotoGrid';
import PhotoImg from '../../../components/PhotoImg';
import CommentBox from '../../../components/CommentBox';
import { NoteFormatInfo } from '../../../components/NoteRich';
import EventEditModal from '../../../components/EventEditModal';
import PhotoEditDialog from '../../../components/PhotoEditDialog';
import MoveDialog from '../../../components/MoveDialog';
import SeparateDayModal from '../../../components/SeparateDayModal';
import SelBar from '../../../components/SelBar';
import { CopyButton, DownloadButton, FavSelButton, ShareButtons, VaultSelButton, ZipButton } from '../../../components/PhotoActions';
import { FavStar } from '../../../components/FavButtons';
import { NestIllustration } from '../../../components/Illustrations';
import { OwnerBadge } from '../../../components/UserCircle';
import { useLibrary } from '../../../core/store';
import { useUI } from '../../../core/ui';
import { useSession } from '../../../core/session';
import { useRangeSelect } from '../../../core/useRangeSelect';
import { useSelectAll } from '../../../core/useSelectAll';
import { confirmDeletePhotos } from '../../../core/confirm';
import { downloadZip } from '../../../core/zip';
import { ownerOf } from '../../../core/users';
import { fmtRange, plural } from '../../../core/utils';

export default function AlbumPage() {
  const { ready } = useLibrary();
  return ready ? <AlbumContent /> : <AlbumSkeleton />;
}

function AlbumContent() {
  const { id } = useParams();
  const router = useRouter();
  const { albums, albumMap, byAlbum, favAlbumIds, commentCount, actions } = useLibrary();
  const { openViewer, openUpload } = useUI();
  const me = useSession();

  const album = albumMap.get(id) || null;
  const photos = useMemo(() => {
    const list = byAlbum.get(id) || [];
    return [...list].sort((a, b) => (a.takenAt || '').localeCompare(b.takenAt || ''));
  }, [byAlbum, id]);

  const editable = (p) => me?.role === 'admin' || ownerOf(p) === me?.id;
  const canEditAlbum = Boolean(album && (me?.role === 'admin' || ownerOf(album) === me?.id));

  const [selecting, setSelecting] = useState(false);
  const [sel, setSel] = useState(() => new Set());
  const [editing, setEditing] = useState(false);
  const [editor, setEditor] = useState(null);
  const [mover, setMover] = useState(null);
  const [sepIds, setSepIds] = useState(null); // null | string[] (preselected ids for SeparateDayModal)

  const ids = useMemo(() => photos.map((p) => p.id), [photos]);
  const range = useRangeSelect({ order: ids, sel, setSel, canPick: (pid) => { const ph = photos.find((x) => x.id === pid); return Boolean(ph && editable(ph)); } });
  const stop = () => { setSelecting(false); setSel(new Set()); range.forget(); };

  useSelectAll({
    selecting,
    onEscape: stop,
    onSelectAll: () => {
      const mine = photos.filter(editable);
      if (!mine.length) return;
      setSelecting(true);
      setSel(new Set(mine.map((p) => p.id)));
    },
  });

  const sortedAlbums = useMemo(() => [...albums].sort((a, b) => (b.date || '').localeCompare(a.date || '')), [albums]);
  const idx = sortedAlbums.findIndex((a) => a.id === id);
  const prev = idx > 0 ? sortedAlbums[idx - 1] : null;
  const next = idx >= 0 && idx < sortedAlbums.length - 1 ? sortedAlbums[idx + 1] : null;

  if (!album) {
    return (
      <div className="empty-page">
        <NestIllustration className="empty-art" />
        <h1>Album not found</h1>
        <p>This event or day may have been moved or deleted.</p>
        <Link href="/events" className="btn btn-primary btn-sm">Back to events</Link>
      </div>
    );
  }

  const cover = photos.find((p) => p.id === album.cover) || photos[0] || null;
  const chosen = photos.filter((p) => sel.has(p.id));
  const chosenMine = chosen.filter(editable);
  const notesCount = commentCount.get('album:' + album.id) || 0;
  const backHref = album.type === 'day' ? '/timeline' : '/events';
  const backLabel = album.type === 'day' ? 'Timeline' : 'Events';

  return (
    <div className="album">
      <div className="album-top">
        <Link href={backHref} className="back"><Icon name="chevL" size={16} />{backLabel}</Link>
        <span className="pill">{album.type === 'day' ? 'Random day' : 'Event'}</span>
      </div>

      <header className="album-head">
        <div className="album-info">
          <h1>{album.title}</h1>
          <div className="album-chips">
            <span className="chip"><Icon name="calendar" size={14} />{fmtRange(album.date, album.endDate)}</span>
            <span className="chip"><Icon name="grid" size={14} />{plural(photos.length, 'memory', 'memories')}</span>
            <OwnerBadge item={album} />
          </div>
          {album.description && <p className="album-desc">{album.description}</p>}
          <div className="album-actions">
            <button type="button" className="btn btn-primary btn-sm" onClick={() => openUpload({ albumId: album.id })}>
              <Icon name="plus" size={15} strokeWidth={2.4} />Add photos
            </button>
            <FavStar id={album.id} on={favAlbumIds.has(album.id)} toggle={actions.toggleFavAlbum} label className="btn btn-ghost btn-sm" />
            {canEditAlbum && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>
                <Icon name="edit" size={15} />Edit
              </button>
            )}
            {canEditAlbum && album.type === 'day' && photos.length > 1 && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSepIds([])}>
                <Icon name="split" size={15} />Separate
              </button>
            )}
            <button type="button" className={`btn btn-sm ${selecting ? 'btn-sun sel-done' : 'btn-ghost'}`} disabled={!photos.length} onClick={() => (selecting ? stop() : setSelecting(true))}>
              <Icon name={selecting ? 'close' : 'check'} size={15} strokeWidth={2.3} />{selecting ? 'Done' : 'Select'}
            </button>
            {photos.length > 0 && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => downloadZip(album.title, photos.map((p) => ({ id: p.id, folder: '' })))}>
                <Icon name="zip" size={15} />Zip
              </button>
            )}
          </div>
        </div>

        {cover && (
          <figure className="album-cover" onClick={() => openViewer(ids, Math.max(0, ids.indexOf(cover.id)), { albumId: album.id })}>
            <span className="ph"><PhotoImg photo={cover} eager /></span>
            <figcaption>
              <span>{album.title}</span>
              <span>{fmtRange(album.date, album.endDate)}</span>
            </figcaption>
          </figure>
        )}
      </header>

      <div className="album-section-head">
        <h2>Photos &amp; videos</h2>
        <span className="muted">{plural(photos.length, 'item')}</span>
      </div>

      {photos.length === 0 ? (
        <div className="empty-inline">
          <p>No memories in this {album.type === 'day' ? 'day' : 'event'} yet.</p>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => openUpload({ albumId: album.id })}>
            <Icon name="plus" size={15} />Add memories
          </button>
        </div>
      ) : (
        <PhotoGrid
          photos={photos}
          selecting={selecting}
          selected={sel}
          onToggle={(pid, shift) => range.pick(pid, shift)}
          onOpen={(i) => openViewer(ids, i, { albumId: album.id })}
          onSelect={(ph) => { setSelecting(true); setSel(new Set([ph.id])); }}
          onEdit={(ph) => setEditor([ph.id])}
          onMove={(ph) => setMover([ph.id])}
        />
      )}

      <section className="album-comments card-c">
        <div className="album-notes-head">
          <h2>Notes {notesCount > 0 ? `(${notesCount})` : ''}</h2>
          <NoteFormatInfo />
        </div>
        <CommentBox targetType="album" targetId={album.id} placeholder="Write a note about this event" />
      </section>

      {(prev || next) && (
        <nav className="album-pager" aria-label="Adjacent albums">
          {prev ? (
            <Link href={`/albums/${prev.id}`} className="pager-link">
              <Icon name="chevL" size={16} />
              <span><small>Newer</small>{prev.title}</span>
            </Link>
          ) : <span />}
          {next ? (
            <Link href={`/albums/${next.id}`} className="pager-link right">
              <span><small>Older</small>{next.title}</span>
              <Icon name="chevR" size={16} />
            </Link>
          ) : <span />}
        </nav>
      )}

      {selecting && (
        <SelBar
          count={sel.size}
          allOn={sel.size > 0}
          onToggleAll={() => setSel(sel.size ? new Set() : new Set(photos.filter(editable).map((p) => p.id)))}
          onClose={stop}
          primary={<>
            <button type="button" className="btn btn-primary btn-sm" disabled={!chosenMine.length} onClick={() => setMover(chosenMine.map((p) => p.id))}><Icon name="folder" size={15} />Move to…</button>
            {canEditAlbum && album.type === 'day' && chosenMine.length > 0 && chosenMine.length < photos.length && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSepIds(chosenMine.map((p) => p.id))}><Icon name="split" size={15} />Separate card</button>
            )}
            <button type="button" className="btn btn-ghost btn-sm" disabled={!chosenMine.length} onClick={() => setEditor(chosenMine.map((p) => p.id))}><Icon name="calendar" size={15} />Date &amp; circles</button>
            <FavSelButton photos={chosen} onDone={stop} />
            <DownloadButton photos={chosen} />
          </>}
          more={<>
            <VaultSelButton photos={chosenMine} onDone={stop} />
            <ShareButtons photos={chosen} onDone={stop} />
            <ZipButton photos={chosen} name={album.title} />
            {chosen.length === 1 && <CopyButton photo={chosen[0]} />}
            <button type="button" className="btn btn-ghost btn-sm selbar-danger" disabled={!chosenMine.length} onClick={async () => { if (await confirmDeletePhotos(chosenMine.length)) { actions.deletePhotos(chosenMine.map((p) => p.id)); stop(); } }}><Icon name="trash" size={15} />Delete</button>
          </>}
        />
      )}

      {editing && (
        <EventEditModal
          album={album}
          count={photos.length}
          showKind
          onClose={() => setEditing(false)}
          onDeleted={() => { setEditing(false); router.push(backHref); }}
        />
      )}
      {editor && <PhotoEditDialog ids={editor} onClose={() => setEditor(null)} onDone={stop} />}
      {mover && <MoveDialog ids={mover} onClose={() => setMover(null)} onDone={stop} />}
      {sepIds !== null && (
        <SeparateDayModal
          album={album}
          photos={photos}
          initialSelected={sepIds}
          onClose={() => setSepIds(null)}
          onDone={stop}
        />
      )}
    </div>
  );
}
