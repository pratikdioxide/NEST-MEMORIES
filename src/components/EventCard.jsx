'use client';
import { useState } from 'react';
import Link from 'next/link';
import Icon from './Icon';
import PhotoImg from './PhotoImg';
import { useLibrary } from '@/lib/store';
import { fmtRange, monthOf, plural } from '@/lib/utils';

export function EventBody({ album, cover, count }) {
  return (
    <>
      <span className="ecard-media">
        {cover ? <PhotoImg photo={cover} /> : null}
        <span className="ecard-date">{monthOf(album.date)}<b>{album.date?.slice(8, 10)}</b></span>
        <button type="button" className="ecard-edit" aria-label={`Edit ${album.title}`} data-edit>
          <Icon name="edit" size={15} />
        </button>
      </span>
      <span className="ecard-body">
        <span className="ecard-month">{monthOf(album.date)}</span>
        <span className="ecard-title">{album.title}</span>
        <span className="ecard-meta">{fmtRange(album.date, album.endDate)} · {plural(count, 'photo')}</span>
      </span>
    </>
  );
}

export default function EventCard({ album, cover, count = 0 }) {
  const { actions } = useLibrary();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState({ title: album.title, date: album.date, endDate: album.endDate || '', description: album.description || '' });
  const [confirming, setConfirming] = useState(false);

  const save = (e) => {
    e.preventDefault();
    if (!draft.title.trim() || !draft.date) return;
    actions.updateAlbum(album.id, {
      title: draft.title.trim(),
      date: draft.date,
      endDate: draft.endDate || null,
      description: draft.description.trim(),
    });
    setOpen(false);
  };

  if (open) {
    return (
      <div className="ecard-wrap open">
        <div className="ecard ecard-editing">
          <EventBody album={draft} cover={cover} count={count} />
        </div>
        <form className="ecard-panel" onSubmit={save}>
          <label className="lbl wide">Name<input className="field" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} autoFocus /></label>
          <label className="lbl">Starts<input className="field" type="date" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} /></label>
          <label className="lbl">Ends (optional)<input className="field" type="date" value={draft.endDate} onChange={(e) => setDraft({ ...draft, endDate: e.target.value })} /></label>
          <label className="lbl wide">Description<input className="field" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} placeholder="A line about the day" /></label>
          {confirming && (
            <p className="wide" style={{ color: 'var(--muted)', fontSize: 13.5, marginTop: 12 }}>
              Delete “{album.title}”? {count > 0 && 'Choose whether its photos should wait in the lobby.'}
            </p>
          )}
          <div className="ecard-panel-actions">
            {!confirming ? (
              <>
                <button type="submit" className="btn btn-primary btn-sm" disabled={!draft.title.trim() || !draft.date}>Save</button>
                <Link href={`/albums/${album.id}`} className="btn btn-ghost btn-sm">Open event</Link>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>Cancel</button>
                <button type="button" className="btn btn-quiet btn-sm" style={{ marginLeft: 'auto' }} onClick={() => setConfirming(true)}><Icon name="trash" size={15} />Delete</button>
              </>
            ) : (
              <>
                <button type="button" className="btn btn-sky btn-sm" onClick={() => { actions.deleteAlbum(album.id, true); }}>Delete, keep photos in lobby</button>
                <button type="button" className="btn btn-pink btn-sm" onClick={() => actions.deleteAlbum(album.id, false)}>Delete with photos</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirming(false)}>Go back</button>
              </>
            )}
          </div>
        </form>
      </div>
    );
  }

  return (
    <Link
      href={`/albums/${album.id}`}
      className="ecard"
      onClick={(e) => {
        if (e.target.closest('[data-edit]')) { e.preventDefault(); setOpen(true); }
      }}
    >
      <EventBody album={album} cover={cover} count={count} />
    </Link>
  );
}
