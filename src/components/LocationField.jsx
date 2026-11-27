'use client';
import { useRef, useState } from 'react';
import PhotoImg from './PhotoImg';
import { locationFromSidecar, locationKey, locationLabel } from '../core/location.mjs';

/* A reusable, explicit choice: never silently copy a neighbouring photo's location. */
export default function LocationField({ value, onChange, photos = [], note }) {
  const [error, setError] = useState('');
  const input = useRef(null);
  const choices = [];
  const seen = new Set();
  for (const p of photos) {
    const key = locationKey(p.location);
    if (key && !seen.has(key)) { seen.add(key); choices.push(p); }
  }
  const edit = (key, text) => onChange({ ...(value || {}), [key]: text, source: 'manual' });
  const lat = value?.latitude ?? '', lon = value?.longitude ?? '';
  const sidecar = async (file) => {
    if (!file) return;
    if (file.size > 1024 * 1024) { setError('Choose a sidecar JSON smaller than 1 MB.'); return; }
    try {
      const found = locationFromSidecar(JSON.parse(await file.text()));
      if (!found) throw new Error('No usable location in this JSON.');
      onChange(found); setError('');
    } catch (_) { setError('No usable location found. Choose the matching Google Photos JSON for this media.'); }
  };
  return <fieldset style={{ border: 0, padding: 0, margin: '16px 0', minWidth: 0 }}>
    <legend className="lbl-t">Location</legend>
    {note && <p className="hint">{note}</p>}
    {choices.length > 0 && <>
      <label className="lbl">Select location from these images / videos
        <select className="field" value="" onChange={(e) => { const p = choices.find((p) => p.id === e.target.value); if (p) onChange(p.location); }}>
          <option value="">Choose a media location…</option>
          {choices.map((p) => <option key={p.id} value={p.id}>{locationLabel(p.location)}{p.location.source === 'landmark' ? ' (suggested)' : ''} — {p.name || 'Photo'}</option>)}
        </select>
      </label>
      <div className="row-wrap" style={{ gap: 8, margin: '8px 0' }}>
        {choices.slice(0, 8).map((p) => <button key={p.id} type="button" className="btn btn-ghost btn-sm" title={locationLabel(p.location)} aria-label={`Use ${locationLabel(p.location)}`} onClick={() => onChange(p.location)}>
          <span style={{ width: 32, height: 32, overflow: 'hidden', display: 'inline-block', borderRadius: 4 }}><PhotoImg photo={p} badge="sm" /></span>
          <span style={{ maxWidth: 130, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{locationLabel(p.location)}</span>
        </button>)}
      </div>
    </>}
    <label className="lbl">Place name<input className="field" value={value?.name || ''} maxLength={500} onChange={(e) => edit('name', e.target.value)} placeholder="Place, city or country" /></label>
    <div className="row2" style={{ marginTop: 8 }}>
      <label className="lbl">Latitude<input className="field" type="number" min="-90" max="90" step="any" value={lat} required={lon !== ''} onChange={(e) => edit('latitude', e.target.value)} placeholder="28.6139" /></label>
      <label className="lbl">Longitude<input className="field" type="number" min="-180" max="180" step="any" value={lon} required={lat !== ''} onChange={(e) => edit('longitude', e.target.value)} placeholder="77.2090" /></label>
    </div>
    {value?.source && <p className="hint">{value.source === 'landmark' ? 'Suggested by landmark recognition — verify before using.' : `Source: ${value.source}.`}</p>}
    <div className="row-wrap" style={{ gap: 8, marginTop: 8 }}>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange(null)}>Clear location</button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => input.current?.click()}>Read matching sidecar JSON</button>
      {value?.source === 'landmark' && <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange({ ...value, source: 'manual' })}>Confirm this location</button>}
    </div>
    <input ref={input} type="file" accept=".json,application/json" hidden onChange={(e) => { sidecar(e.target.files?.[0]); e.target.value = ''; }} />
    {error && <p className="hint" role="alert">{error}</p>}
  </fieldset>;
}
