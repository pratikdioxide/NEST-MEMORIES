'use client';
import { useState } from 'react';
import Link from 'next/link';
import Icon from './Icon';
import Collage from './Collage';
import EventEditModal from './EventEditModal';
import { OwnerBadge } from './UserCircle';
import { fmtRange, monthOf, plural } from '../core/utils';

export default function EventCard({ album, photos = [], count = 0 }) {
  const [editing, setEditing] = useState(false);
  return (
    <>
      <Link
        prefetch={false}
        href={`/albums/${album.id}`}
        className="ecard"
        onClick={(e) => {
          if (e.target.closest('[data-edit]')) { e.preventDefault(); setEditing(true); }
        }}
      >
        <span className="ecard-media">
          <Collage photos={photos} total={count} />
          {!photos.length && <span className="ecard-none">No photos yet</span>}
          <span className="ecard-date">{monthOf(album.date)}<b>{album.date?.slice(8, 10)}</b></span>
          <OwnerBadge item={album} className="ecard-owner" />
          <button type="button" className="ecard-edit" aria-label={`Edit ${album.title}`} data-edit>
            <Icon name="edit" size={15} />
          </button>
        </span>
        <span className="ecard-body">
          <span className="ecard-month">{monthOf(album.date)}</span>
          <span className="ecard-title">{album.title}</span>
          <span className="ecard-meta">{fmtRange(album.date, album.endDate)} · {plural(count, 'photo')}</span>
        </span>
      </Link>
      {editing && <EventEditModal album={album} count={count} onClose={() => setEditing(false)} />}
    </>
  );
}
