import Link from 'next/link';
import { thumbUrl } from '@/lib/media';
import { fmtDate } from '@/lib/format';

export type FolderAlbum = { id: number; name: string; date: string; count: number; covers: number[] };

/** A translucent "frosted glass" folder with the album's newest photos peeking out of it. */
export default function AlbumFolder({ a }: { a: FolderAlbum }) {
  return (
    <Link href={`/albums/${a.id}`} className="fold">
      <div className="fold-art">
        <span className="fold-back" />
        {a.covers.slice(0, 3).map((id, k) => (
          <i key={id} className={`fold-ph p${k + 1}`} style={{ backgroundImage: `url(${thumbUrl(id)})` }} />
        ))}
        <span className="fold-front" />
      </div>
      <b className="fold-name">{a.name}</b>
      <span className="fold-count">{a.count} {a.count === 1 ? 'photo' : 'photos'}</span>
      <small className="fold-date">{fmtDate(`${a.date}T00:00:00Z`)}</small>
    </Link>
  );
}
