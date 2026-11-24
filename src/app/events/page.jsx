'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import Icon from '../../components/Icon';
import EventCard from '../../components/EventCard';
import Dropdown from '../../components/Dropdown';
import Windowed from '../../components/Windowed';
import { NestIllustration } from '../../components/Illustrations';
import CirclePicker from '../../components/CirclePicker';
import { useLibrary } from '../../core/store';
import { plural, todayISO, yearOf } from '../../core/utils';

function NewEventForm({ onDone }) {
  const { actions, circles } = useLibrary();
  const [inCircles, setInCircles] = useState(() => new Set());
  const [form, setForm] = useState({ title: '', date: todayISO(), endDate: '', description: '' });
  const submit = (e) => {
    e.preventDefault();
    if (!form.title.trim()) return;
    const id = actions.addAlbum({ title: form.title.trim(), date: form.date, endDate: form.endDate || null, description: form.description.trim() });
    if (inCircles.size) actions.setAlbumCircles(id, [...inCircles]);
    onDone?.();
  };
  return (
    <form className="ecard-panel new-event" onSubmit={submit}>
      <label className="lbl wide">Name<input className="field" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Weekend in Rishikesh" autoFocus /></label>
      <label className="lbl">Starts<input className="field" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></label>
      <label className="lbl">Ends (optional)<input className="field" type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} /></label>
      <label className="lbl wide">Description<input className="field" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
      <div className="wide">
        <CirclePicker circles={circles} on={inCircles} onToggle={(id) => setInCircles((cur) => { const n = new Set(cur); n.has(id) ? n.delete(id) : n.add(id); return n; })} />
      </div>
      <div className="ecard-panel-actions">
        <button type="submit" className="btn btn-primary btn-sm" disabled={!form.title.trim()}>Create event</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

export default function EventsPage() {
  const { events, byAlbum } = useLibrary();
  const [adding, setAdding] = useState(false);

  const withCovers = useMemo(() => events.map((ev) => {
    const list = byAlbum.get(ev.id) || [];
    const cover = list.find((p) => p.id === ev.cover) || list[0];
    // cover first, then the rest in order — the card shows the first four
    const lead = cover ? [cover, ...list.filter((p) => p.id !== cover.id)] : list;
    return { album: ev, list, lead };
  }), [events, byAlbum]);

  const years = useMemo(() => {
    const set = [...new Set(withCovers.map((e) => yearOf(e.album.date)))].sort((a, b) => b - a);
    return set.map((y) => ({
      year: y,
      items: withCovers.filter((e) => yearOf(e.album.date) === y).sort((a, b) => a.album.date.localeCompare(b.album.date)),
    }));
  }, [withCovers]);

  // Jump to a year, and keep the dropdown in step with what's on screen
  const [activeYear, setActiveYear] = useState(null);
  useEffect(() => {
    const els = years.map((y) => document.getElementById(`y${y.year}`)).filter(Boolean);
    if (!els.length) return;
    const onScroll = () => {
      let cur = els[0];
      for (const el of els) { if (el.getBoundingClientRect().top <= 140) cur = el; }
      setActiveYear(Number(cur.id.slice(1)));
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [years]);
  const jumpTo = (year) => {
    setActiveYear(year);
    document.getElementById(`y${year}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="events-page" id="top">
      <header className="page-head ap-head" style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 18, flexWrap: 'wrap', textAlign: 'left' }}>
        <div>
          <p className="eyebrow">The chapters</p>
          <h1>Events</h1>
          <p>{plural(events.length, 'event')} from {years.length ? `${years[years.length - 1].year} to ${years[0].year}` : 'the beginning'}.</p>
        </div>
        <div className="row-wrap" style={{ gap: 8 }}>
          {years.length > 1 && (
            <Dropdown
              label="Jump to year"
              icon="calendar"
              value={activeYear ?? years[0].year}
              onChange={jumpTo}
              options={years.map((y) => ({ value: y.year, label: String(y.year), hint: y.items.length }))}
            />
          )}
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
          {years.map((y, yi) => (
            <section key={y.year} id={`y${y.year}`} className="yb-year">
              <div className="yb-year-head">
                <h2>{y.year}</h2>
                <small>{plural(y.items.length, 'event')}</small>
              </div>
              <Windowed initial={yi === 0} estimate={Math.ceil(y.items.length / 3) * 340}>
                <div className="yb-grid">
                  {y.items.map(({ album, lead, list }) => (
                    <EventCard key={album.id} album={album} photos={lead} count={list.length} />
                  ))}
                </div>
              </Windowed>
            </section>
          ))}
        </div>
      )}

    </div>
  );
}
