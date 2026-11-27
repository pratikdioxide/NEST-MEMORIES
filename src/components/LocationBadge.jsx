import { locationLabel, normalizeLocation } from '../core/location.mjs';

export default function LocationBadge({ location, status, empty = false }) {
  const l = normalizeLocation(location);
  if (!l) return empty ? <p className="hint">Location: {status === 'queued' || status === 'processing' ? 'checking metadata…' : status === 'error' ? 'check failed — retry in Settings' : 'unknown — add it in Edit photo'}</p> : null;
  const text = `${locationLabel(l)}${l.source === 'landmark' ? ' · suggested, verify' : ''}`;
  return <span className="hint" style={{ display: 'block', margin: '8px 0', overflowWrap: 'anywhere' }} title={`Location source: ${l.source}${l.name && l.latitude != null ? '. Place names © OpenStreetMap contributors (unless manually entered).' : ''}`}>
    {l.latitude != null ? <a href={`https://www.openstreetmap.org/?mlat=${l.latitude}&mlon=${l.longitude}#map=14/${l.latitude}/${l.longitude}`} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>{text} ↗</a> : text}
    <small style={{ display: 'block' }}>{l.source === 'manual' ? 'User selected' : l.source === 'landmark' ? 'AI landmark suggestion' : `From ${l.source.toUpperCase()} metadata`}</small>
  </span>;
}
