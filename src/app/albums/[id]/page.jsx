'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import Icon from '@/components/Icon';
import PhotoImg from '@/components/PhotoImg';
import PhotoGrid from '@/components/PhotoGrid';
import CommentBox from '@/components/CommentBox';
import { NestIllustration } from '@/components/Illustrations';
import { useLibrary } from '@/lib/store';
import { useUI } from '@/lib/ui';
import { fmtDate, fmtRange, plural } from '@/lib/utils';

export default function AlbumPage() {
  const { id } = useParams();
  const router = useRouter();
  const { albumMap, byAlbum, sorted, ready, actions } = useLibrary();
  const { openViewer, openUpload } = useUI();
  const album = albumMap.get(id);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(null);
  const [confirming, setConfirming] = useState(false);

  if (!album) {
    return ready ? (
      <div className="empty-page">
        <NestIllustration className="empty-art" />
        <h1>We couldn’t find that album</h1>
        <p>It may have been removed from Events.</p>
        <Link href="/events" className="btn btn-primary">Go to events</Link>
      </div>
    ) : <div className="empty-page"><p>Loading…</p></div>;
  }

  const photos = byAlbum.get(id) || [];
  const cover = photos.find((p) => p.id === album.cover) || photos[0];
  const i = sorted.findIndex((a) => a.id === id);
  const newer = i > 0 ? sorted[i - 1] : null;
  const older = i < sorted.length - 1 ? sorted[i + 1] : null;
  const ids = photos.map((p) => p.id);
  const isEvent = album.type === 'event';
  const isNewest = sorted.length > 0 && sorted[0].id === album.id;
  const savedDraft = draft || { title: album.title, date: album.date, endDate: album.endDate || '', description: album.description || '', type: album.type };

  const startEdit = () => {
    setDraft({ title: album.title, date: album.date, endDate: album.endDate || '', description: album.description || '', type: album.type });
    setConfirming(false);
    setEditing(true);
  };
  const saveEdit = (e) => {
    e.preventDefault();
    if (!savedDraft.title.trim() || !savedDraft.date) return;
    actions.updateAlbum(album.id, {
      title: savedDraft.title.trim(),
      date: savedDraft.date,
      endDate: savedDraft.endDate || null,
      description: savedDraft.description.trim(),
      type: savedDraft.type,
    });
    setEditing(false);
  };
  const destroy = (keep) => {
    actions.deleteAlbum(album.id, keep);
    router.push('/events');
  };

  return (
    <div className="album">
      <Link href={isEvent ? '/events' : '/photos'} className="back"><Icon name="left" size={16} strokeWidth={2.4} />{isEvent ? 'Events' : 'All photos'}</Link>

      <header className="album-head">
        <div className="album-info">
          <p className="eyebrow">{isEvent ? 'Event' : 'Random day'}</p>
          {editing ? (
            <form className="album-edit" onSubmit={saveEdit}>
              <label className="lbl wide">Name<input className="field" value={savedDraft.title} onChange={(e) => setDraft({ ...savedDraft, title: e.target.value })} autoFocus /></label>
              <label className="lbl">Starts<input className="field" type="date" value={savedDraft.date} onChange={(e) => setDraft({ ...savedDraft, date: e.target.value })} /></label>
              <label className="lbl">Ends (optional)<input className="field" type="date" value={savedDraft.endDate} onChange={(e) => setDraft({ ...savedDraft, endDate: e.target.value })} /></label>
              <label className="lbl wide">Description<input className="field" value={savedDraft.description} onChange={(e) => setDraft({ ...savedDraft, description: e.target.value })} placeholder="A line about this day" /></label>
              <div className="wide">
                <span className="lbl" style={{ marginBottom: 6 }}>Kind</span>
                <div className="seg" role="radiogroup" aria-label="Album kind">
                  <button type="button" role="radio" aria-checked={savedDraft.type === 'event'} className={savedDraft.type === 'event' ? 'on' : ''} onClick={() => setDraft({ ...savedDraft, type: 'event' })}>Event</button>
                  <button type="button" role="radio" aria-checked={savedDraft.type === 'day'} className={savedDraft.type === 'day' ? 'on' : ''} onClick={() => setDraft({ ...savedDraft, type: 'day' })}>Random day</button>
                </div>
              </div>
              {confirming && <p className="wide" style={{ marginTop: 14, color: 'var(--muted)', fontSize: 13.5 }}>Delete “{album.title}”? {photos.length > 0 && 'You can send its photos to the lobby instead.'}</p>}
              <div className="album-edit-actions">
                {!confirming ? (
                  <>
                    <button type="submit" className="btn btn-primary btn-sm" disabled={!savedDraft.title.trim() || !savedDraft.date}>Save changes</button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>Cancel</button>
                    <button type="button" className="btn btn-quiet btn-sm" style={{ marginLeft: 'auto' }} onClick={() => setConfirming(true)}><Icon name="trash" size={15} />Delete</button>
                  </>
                ) : (
                  <>
                    <button type="button" className="btn btn-sky btn-sm" onClick={() => destroy(true)}>Delete, keep photos in lobby</button>
                    <button type="button" className="btn btn-pink btn-sm" onClick={() => destroy(false)}>Delete with photos</button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirming(false)}>Go back</button>
                  </>
                )}
              </div>
            </form>
          ) : (
            <>
              <h1>{album.title}</h1>
              <div className="album-chips">
                <span className="chip"><Icon name="calendar" size={13} />{fmtRange(album.date, album.endDate)}</span>
                <span className="chip"><Icon name="image" size={13} />{plural(photos.length, 'photo')}</span>
                {isNewest && <span className="chip chip-sun">Latest</span>}
              </div>
              {album.description && <p className="album-desc">{album.description}</p>}
              <div className="album-actions">
                <button type="button" className="btn btn-primary" disabled={!photos.length} onClick={() => openViewer(ids, 0, { albumId: id })}><Icon name="play" size={14} />Open gallery</button>
                <button type="button" className="btn btn-ghost" onClick={() => openUpload({ albumId: id })}><Icon name="plus" size={17} strokeWidth={2.3} />Add photos</button>
                <button type="button" className="btn btn-ghost" onClick={startEdit}><Icon name="edit" size={16} />Edit {isEvent ? 'event' : 'day'}</button>
              </div>
            </>
          )}
        </div>

        {cover && !editing && (
          <button type="button" className="album-cover" onClick={() => openViewer(ids, photos.indexOf(cover), { albumId: id })} aria-label="Open cover photo">
            <span className="ph"><PhotoImg photo={cover} full eager /></span>
            <figcaption><span>{fmtDate(album.date, false)}</span><span>{isEvent ? 'event' : 'day'}</span></figcaption>
          </button>
        )}
      </header>

      <div className="album-section-head">
        <h2>{isEvent ? 'The event' : 'The day'}</h2>
        <span style={{ color: 'var(--muted)', fontSize: 13 }}>{photos.length ? `${plural(photos.length, 'photo')} · ${fmtDate(album.date)}` : ''}</span>
      </div>

      {photos.length ? (
        <PhotoGrid photos={photos} onOpen={(n) => openViewer(ids, n, { albumId: id })} />
      ) : (
        <div className="empty-inline"><NestIllustration className="empty-art sm" /><p>No photos here yet.</p><button type="button" className="btn btn-primary btn-sm" onClick={() => openUpload({ albumId: id })}>Add photos</button></div>
      )}

      <section className="album-comments card-c">
        <h2>{isEvent ? 'Event comments' : 'Group comments'}</h2>
        <CommentBox targetType="album" targetId={id} placeholder={`Comment on ${album.title}`} />
      </section>

      <nav className="album-pager" aria-label="Neighbouring albums">
        {newer ? <Link href={`/albums/${newer.id}`} className="pager-link"><Icon name="left" size={17} strokeWidth={2.4} /><span><small>Newer</small>{newer.title}</span></Link> : <span />}
        {older ? <Link href={`/albums/${older.id}`} className="pager-link right"><span><small>Older</small>{older.title}</span><Icon name="right" size={17} strokeWidth={2.4} /></Link> : <span />}
      </nav>
    </div>
  );
}
