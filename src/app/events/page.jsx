'use client';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import Icon from '@/components/Icon';
import EventCard from '@/components/EventCard';
import PhotoImg from '@/components/PhotoImg';
import { NestIllustration } from '@/components/Illustrations';
import { useLibrary } from '@/lib/store';
import { fmtDate, monthOf, plural, todayISO, yearOf } from '@/lib/utils';

function NewEventForm({ onDone }) {
  const { actions } = useLibrary();
  const [form, setForm] = useState({ title: '', date: todayISO(), endDate: '', description: '' });
  const submit = (e) => {
    e.preventDefault();
    if (!form.title.trim()) return;
    actions.addAlbum({ title: form.title.trim(), date: form.date, endDate: form.endDate || null, description: form.description.trim() });
    onDone?.();
  };
  return (
    <form className="ecard-panel new-event" onSubmit={submit}>
      <label className="lbl wide">Name<input className="field" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Weekend in Rishikesh" autoFocus /></label>
      <label className="lbl">Starts<input className="field" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></label>
      <label className="lbl">Ends (optional)<input className="field" type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} /></label>
      <label className="lbl wide">Description<input className="field" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
      <div className="ecard-panel-actions">
        <button type="submit" className="btn btn-primary btn-sm" disabled={!form.title.trim()}>Create event</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

export default function EventsPage() {
  const { events, byAlbum, sorted } = useLibrary();
  const [adding, setAdding] = useState(false);
  const [dayFilter, setDayFilter] = useState(false);

  const withCovers = useMemo(() => events.map((ev) => {
    const list = byAlbum.get(ev.id) || [];
    const cover = list.find((p) => p.id === ev.cover) || list[0];
    return { album: ev, list, cover };
  }), [events, byAlbum]);

  const years = useMemo(() => {
    const set = [...new Set(withCovers.map((e) => yearOf(e.album.date)))].sort((a, b) => b - a);
    return set.map((y) => ({
      year: y,
      items: withCovers.filter((e) => yearOf(e.album.date) === y).sort((a, b) => a.album.date.localeCompare(b.album.date)),
    }));
  }, [withCovers]);

  const days = useMemo(() => sorted.filter((a) => a.type === 'day'), [sorted]);
  const daysPhotos = useMemo(
    () => days.flatMap((a) => (byAlbum.get(a.id) || [])).sort((a, b) => b.takenAt.localeCompare(a.takenAt)),
    [days, byAlbum]
  );

  return (
    <div className="events-page" id="top">
      <header className="page-head ap-head" style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 18, flexWrap: 'wrap', textAlign: 'left' }}>
        <div>
          <p className="eyebrow">The chapters</p>
          <h1>Events</h1>
          <p>{plural(events.length, 'event')} from {years.length ? `${years[years.length - 1].year} to ${years[0].year}` : 'the beginning'} — plus {plural(days.length, 'random day')}.</p>
        </div>
        <div className="row-wrap" style={{ gap: 8 }}>
          <Link href="/photos" className="btn btn-ghost btn-sm"><Icon name="grid" size={15} />All photos</Link>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setAdding((a) => !a)}>
            <Icon name={adding ? 'close' : 'plus'} size={16} strokeWidth={2.3} />{adding ? 'Cancel' : 'New event'}
          </button>
        </div>
      </header>

      {adding && <NewEventForm onDone={() => setAdding(false)} />}

      {years.length === 0 && !adding ? (
        <div className="empty-page"><NestIllustration className="empty-art" /><h1>No events yet</h1><p>Upload a batch and make one.</p></div>
      ) : (
        <div className="yb">
          {years.map((y) => (
            <section key={y.year} className="yb-year">
              <div className="yb-year-head">
                <h2>{y.year}</h2>
                <small>{plural(y.items.length, 'event')}</small>
              </div>
              <div className="yb-grid">
                {y.items.map(({ album, cover, list }) => (
                  <EventCard key={album.id} album={album} cover={cover} count={list.length} />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      <section className="year days" style={{ marginTop: 40 }}>
        <div className="days-head">
          <h3>Random days</h3>
          <span>{plural(days.length, 'batch', 'batches')} · {plural(daysPhotos.length, 'photo')} uploaded without an event</span>
          <button type="button" className={`btn btn-sm ${dayFilter ? 'btn-sun' : 'btn-ghost'}`} style={{ marginLeft: 'auto' }} onClick={() => setDayFilter((v) => !v)}>
            {dayFilter ? 'Hide list' : 'Show the days'}
          </button>
        </div>
        {dayFilter && (
          <div className="day-list">
            {days.map((a) => {
              const list = byAlbum.get(a.id) || [];
              const cover = list.find((p) => p.id === a.cover) || list[0];
              return (
                <Link key={a.id} href={`/albums/${a.id}`} className="day-row">
                  <span className="day-thumb">{cover && <PhotoImg photo={cover} />}</span>
                  <span className="day-text">
                    <strong>{a.title}</strong>
                    <small>{fmtDate(a.date)} · {monthOf(a.date)} · {plural(list.length, 'photo')}</small>
                  </span>
                  <Icon name="arrow" size={16} className="day-arrow" />
                </Link>
              );
            })}
            {days.length === 0 && <p className="hint">No random days yet.</p>}
          </div>
        )}
      </section>
    </div>
  );
}
