'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import Icon from '@/components/Icon';
import PhotoImg from '@/components/PhotoImg';
import PhotoGrid from '@/components/PhotoGrid';
import CommentBox from '@/components/CommentBox';
import { NestIllustration } from '@/components/Illustrations';
import { useLibrary } from '@/lib/store';
import { useUI } from '@/lib/ui';
import { fmtRange, plural } from '@/lib/utils';

export default function AlbumPage() {
  const { id } = useParams();
  const { albumMap, byAlbum, sorted, ready } = useLibrary();
  const { openViewer, openUpload } = useUI();
  const album = albumMap.get(id);

  if (!album) {
    return ready ? (
      <div className="empty-page">
        <NestIllustration className="empty-art" />
        <h1>We couldn’t find that album</h1>
        <p>It may have been removed from Manage.</p>
        <Link href="/timeline" className="btn btn-orange">Go to timeline</Link>
      </div>
    ) : <div className="empty-page"><p>Loading…</p></div>;
  }

  const photos = byAlbum.get(id) || [];
  const cover = photos.find((p) => p.id === album.cover) || photos[0];
  const i = sorted.findIndex((a) => a.id === id);
  const newer = i > 0 ? sorted[i - 1] : null;
  const older = i < sorted.length - 1 ? sorted[i + 1] : null;
  const ids = photos.map((p) => p.id);

  return (
    <div className="album">
      <Link href="/timeline" className="back"><Icon name="left" size={18} strokeWidth={2.6} />Timeline</Link>
      <header className="album-head">
        <div className="album-info">
          <span className={`mini-tag ${album.type === 'day' ? '' : 'tag-event'}`}>{album.type === 'day' ? 'Random upload day' : 'Event'}</span>
          <h1>{album.title}</h1>
          <div className="album-chips">
            <span className="chip"><Icon name="calendar" size={14} />{fmtRange(album.date, album.endDate)}</span>
            <span className="chip"><Icon name="image" size={14} />{plural(photos.length, 'photo')}</span>
          </div>
          {album.description && <p className="album-desc">{album.description}</p>}
          <div className="album-actions">
            <button type="button" className="btn btn-orange" disabled={!photos.length} onClick={() => openViewer(ids, 0, { albumId: id })}><Icon name="play" size={16} />Open gallery</button>
            <button type="button" className="btn btn-ghost" onClick={() => openUpload({ albumId: id })}><Icon name="plus" size={18} strokeWidth={2.6} />Add photos</button>
          </div>
        </div>
        {cover && (
          <button type="button" className="album-cover" onClick={() => openViewer(ids, photos.indexOf(cover), { albumId: id })} aria-label="Open cover photo">
            <PhotoImg photo={cover} full eager />
          </button>
        )}
      </header>

      {photos.length ? (
        <PhotoGrid photos={photos} onOpen={(n) => openViewer(ids, n, { albumId: id })} />
      ) : (
        <div className="empty-inline"><NestIllustration className="empty-art sm" /><p>No photos here yet.</p><button type="button" className="btn btn-orange" onClick={() => openUpload({ albumId: id })}>Add photos</button></div>
      )}

      <section className="album-comments card-c">
        <h2>{album.type === 'event' ? 'Event comments' : 'Group comments'}</h2>
        <CommentBox targetType="album" targetId={id} placeholder={`Comment on ${album.title}`} />
      </section>

      <nav className="album-pager" aria-label="Neighbouring albums">
        {newer ? <Link href={`/albums/${newer.id}`} className="pager-link"><Icon name="left" size={18} strokeWidth={2.6} /><span><small>Newer</small>{newer.title}</span></Link> : <span />}
        {older ? <Link href={`/albums/${older.id}`} className="pager-link right"><span><small>Older</small>{older.title}</span><Icon name="right" size={18} strokeWidth={2.6} /></Link> : <span />}
      </nav>
    </div>
  );
}
