'use client';
import { useState } from 'react';
import Link from 'next/link';
import Icon from '@/components/Icon';
import PhotoImg from '@/components/PhotoImg';
import { useLibrary } from '@/lib/store';
import { useTheme } from '@/lib/theme';
import { useUI } from '@/lib/ui';
import { fmtDate, plural, todayISO } from '@/lib/utils';

function AlbumRow({ album, count, cover }) {
  const { actions } = useLibrary();
  const [mode, setMode] = useState('view');
  const [draft, setDraft] = useState({ title: album.title, date: album.date, description: album.description || '' });

  if (mode === 'edit') {
    return (
      <li className="mrow editing">
        <div className="mrow-form">
          <label className="lbl">Name<input className="field" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></label>
          <label className="lbl">Date<input className="field" type="date" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} /></label>
          <label className="lbl wide">Description<input className="field" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></label>
        </div>
        <div className="mrow-btns">
          <button type="button" className="btn btn-orange btn-sm" disabled={!draft.title.trim() || !draft.date}
            onClick={() => { actions.updateAlbum(album.id, { title: draft.title.trim(), date: draft.date, description: draft.description.trim() }); setMode('view'); }}>Save changes</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMode('view')}>Cancel</button>
        </div>
      </li>
    );
  }
  if (mode === 'delete') {
    return (
      <li className="mrow deleting">
        <p><strong>Delete “{album.title}”?</strong> It has {plural(count, 'photo')}.</p>
        <div className="mrow-btns">
          <button type="button" className="btn btn-sky btn-sm" onClick={() => actions.deleteAlbum(album.id, true)}>Delete, keep photos in lobby</button>
          <button type="button" className="btn btn-pink btn-sm" onClick={() => actions.deleteAlbum(album.id, false)}>Delete with photos</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMode('view')}>Cancel</button>
        </div>
      </li>
    );
  }
  return (
    <li className="mrow">
      <Link href={`/albums/${album.id}`} className="mrow-main">
        <span className="mrow-thumb">{cover && <PhotoImg photo={cover} />}</span>
        <span className="mrow-text"><strong>{album.title}</strong><small>{fmtDate(album.date)} · {plural(count, 'photo')}</small></span>
      </Link>
      <div className="mrow-btns">
        <button type="button" className="icon-btn" onClick={() => setMode('edit')} aria-label={`Edit ${album.title}`}><Icon name="edit" size={18} /></button>
        <button type="button" className="icon-btn" onClick={() => setMode('delete')} aria-label={`Delete ${album.title}`}><Icon name="trash" size={18} /></button>
      </div>
    </li>
  );
}

export default function SettingsPage() {
  const { albums, photos, comments, sorted, byAlbum, lobby, actions } = useLibrary();
  const { theme, setTheme } = useTheme();
  const { openUpload } = useUI();
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ title: '', date: todayISO(), description: '' });
  const events = sorted.filter((a) => a.type === 'event');
  const days = sorted.filter((a) => a.type === 'day');

  const create = (e) => {
    e.preventDefault();
    if (!form.title.trim()) return;
    actions.addAlbum({ title: form.title.trim(), date: form.date, description: form.description.trim() });
    setForm({ title: '', date: todayISO(), description: '' });
    setAdding(false);
  };
  const exportJson = () => {
    const blob = new Blob([JSON.stringify({ albums, photos, comments }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'nest-library.json';
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const renderRows = (list) => list.map((a) => {
    const ph = byAlbum.get(a.id) || [];
    return <AlbumRow key={a.id + a.title + a.date} album={a} count={ph.length} cover={ph.find((p) => p.id === a.cover) || ph[0]} />;
  });

  return (
    <div className="manage">
      <header className="page-head"><h1>Manage</h1><p>Look, uploads, events and your library.</p></header>

      <div className="manage-grid">
        <section className="card-a m-appearance">
          <h2>Appearance</h2>
          <div className="seg" role="radiogroup" aria-label="Theme">
            <button type="button" role="radio" aria-checked={theme === 'light'} className={theme === 'light' ? 'on' : ''} onClick={() => setTheme('light')}><Icon name="sun" size={18} />Light</button>
            <button type="button" role="radio" aria-checked={theme === 'dark'} className={theme === 'dark' ? 'on' : ''} onClick={() => setTheme('dark')}><Icon name="moon" size={18} />Dark</button>
          </div>
        </section>

        <section className="card-b m-upload">
          <h2>Add photos</h2>
          <p>One photo or a whole batch. Send them to an event, a new event, a random upload day, or the lobby.</p>
          <button type="button" className="btn btn-orange" onClick={() => openUpload({})}><Icon name="upload" size={18} />Choose photos</button>
        </section>

        <section className="card-c m-library">
          <h2>Library</h2>
          <dl className="stats">
            <div><dt>Events</dt><dd>{events.length}</dd></div>
            <div><dt>Random days</dt><dd>{days.length}</dd></div>
            <div><dt>Photos</dt><dd>{photos.length}</dd></div>
            <div><dt>In lobby</dt><dd>{lobby.length}</dd></div>
          </dl>
          <div className="m-btns">
            <button type="button" className="btn btn-ghost btn-sm" onClick={exportJson}><Icon name="download" size={16} />Export JSON</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { if (window.confirm('Reset everything back to the demo library?')) actions.reset(); }}><Icon name="refresh" size={16} />Reset demo data</button>
          </div>
        </section>

        <section className="card-d m-albums">
          <div className="card-head">
            <h2>Events</h2>
            <button type="button" className="btn btn-sky btn-sm" onClick={() => setAdding((a) => !a)}><Icon name={adding ? 'close' : 'plus'} size={16} strokeWidth={2.6} />{adding ? 'Cancel' : 'New event'}</button>
          </div>
          {adding && (
            <form className="mrow editing" onSubmit={create}>
              <div className="mrow-form">
                <label className="lbl">Name<input className="field" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Weekend in Rishikesh" autoFocus /></label>
                <label className="lbl">Date<input className="field" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></label>
                <label className="lbl wide">Description<input className="field" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
              </div>
              <div className="mrow-btns"><button className="btn btn-orange btn-sm" type="submit" disabled={!form.title.trim()}>Create event</button></div>
            </form>
          )}
          <ul className="mlist">{renderRows(events)}</ul>
          <h2 className="sub">Random upload days</h2>
          <ul className="mlist">{renderRows(days)}</ul>
        </section>
      </div>
    </div>
  );
}
