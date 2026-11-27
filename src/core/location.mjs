/* Location only. Never infer a capture location from dates, IPs, owners or neighbours. */
const SOURCES = new Set(['exif', 'xmp', 'video', 'iptc', 'sidecar', 'manual', 'landmark']);
export function coordinates(lat, lon) {
  const numeric = (v) => typeof v === 'number' || (typeof v === 'string' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(v.trim()));
  if (!numeric(lat) || !numeric(lon)) return null;
  const latitude = Number(lat), longitude = Number(lon);
  return Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180
    ? { latitude, longitude } : null;
}
export function normalizeLocation(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const point = coordinates(value.latitude, value.longitude);
  const name = typeof value.name === 'string' ? value.name.replace(/[\x00-\x1f]/g, '').trim().slice(0, 500) : '';
  if (!point && !name) return null;
  const source = SOURCES.has(value.source) ? value.source : 'manual';
  return { ...(point || {}), ...(name ? { name } : {}), source, confidence: source === 'landmark' ? 'suggested' : source === 'manual' ? 'user' : 'metadata' };
}
export function locationLabel(location) {
  const l = normalizeLocation(location);
  if (!l) return '';
  return l.name || `${l.latitude.toFixed(5)}, ${l.longitude.toFixed(5)}`;
}
export function locationKey(location) {
  const l = normalizeLocation(location);
  if (!l) return '';
  return l.name ? l.name.toLowerCase() : `${l.latitude.toFixed(3)},${l.longitude.toFixed(3)}`;
}
// ISO 6709: decimal degrees, degrees/minutes, or degrees/minutes/seconds, optional altitude.
export function iso6709(value) {
  const m = /^\s*([+-])(\d{2}(?:\d{2})?(?:\d{2})?(?:\.\d+)?)([+-])(\d{3}(?:\d{2})?(?:\d{2})?(?:\.\d+)?)(?:[+-]\d+(?:\.\d+)?)?\/?\s*$/.exec(String(value || ''));
  if (!m) return null;
  const parse = (v, width) => {
    const whole = v.split('.')[0].length;
    if (whole === width) return Number(v);
    const deg = Number(v.slice(0, width));
    const min = Number(v.slice(width, width + 2));
    const sec = whole === width + 4 ? Number(v.slice(width + 2)) : 0;
    const minutes = whole === width + 2 ? Number(v.slice(width)) : min;
    return minutes < 60 && sec < 60 ? deg + minutes / 60 + sec / 3600 : NaN;
  };
  return coordinates(parse(m[2], 2) * (m[1] === '-' ? -1 : 1), parse(m[4], 3) * (m[3] === '-' ? -1 : 1));
}
function decimal(value, ref) {
  let result;
  if (typeof value === 'number') result = value;
  else if (Array.isArray(value) && value.length >= 3) result = Number(value[0]) + Number(value[1]) / 60 + Number(value[2]) / 3600;
  else {
    const text = String(value ?? '').trim();
    if (!text) return NaN;
    if (/^[+-]?\d+(?:\.\d+)?$/.test(text)) result = Number(text);
    else {
      const parts = text.match(/\d+(?:\.\d+)?/g);
      if (!parts || parts.length > 3) return NaN;
      const [d, m = '0', s = '0'] = parts;
      if (Number(m) >= 60 || Number(s) >= 60) return NaN;
      result = Number(d) + Number(m) / 60 + Number(s) / 3600;
      if (/^-|[SW]\s*$/i.test(text)) result *= -1;
    }
  }
  return /^(?:S|W|South|West)$/i.test(String(ref || '')) ? -Math.abs(result) : result;
}
function gpsPair(value) {
  const iso = iso6709(value);
  if (iso) return iso;
  if (Array.isArray(value) && value.length === 2) return coordinates(value[0], value[1]);
  const m = /^\s*([+-]?\d+(?:\.\d+)?)\s*[, ]\s*([+-]?\d+(?:\.\d+)?)\s*$/.exec(String(value || ''));
  return m ? coordinates(m[1], m[2]) : null;
}
export function locationFromTags(tags = {}) {
  // ExifTool group names are kept so EXIF wins over XMP and textual place fields.
  const entries = Object.entries(tags);
  const groups = ['EXIF', 'GPS', 'XMP', 'QuickTime', 'Keys', 'UserData', 'ItemList', 'Composite', ''];
  for (const group of groups) {
    const get = (...names) => entries.find(([k]) => names.includes(k.split(':').pop()) && (group ? k.startsWith(group + ':') : !k.includes(':')))?.[1];
    const lat = get('GPSLatitude', 'latitude'), lon = get('GPSLongitude', 'longitude');
    const point = lat != null && lon != null ? coordinates(decimal(lat, get('GPSLatitudeRef')), decimal(lon, get('GPSLongitudeRef'))) : null;
    const pair = point || gpsPair(get('GPSCoordinates', 'GPSPosition', 'Location', 'LocationISO6709'));
    if (pair) return normalizeLocation({ ...pair, source: ['QuickTime', 'Keys', 'UserData', 'ItemList'].includes(group) ? 'video' : group === 'XMP' ? 'xmp' : 'exif' });
  }
  // exifr uses bare names; ExifTool can use multiple nested group names.
  for (const [key, val] of entries) {
    if (/(?:GPSCoordinates|GPSPosition|LocationISO6709)$/.test(key)) {
      const p = gpsPair(val);
      if (p) return normalizeLocation({ ...p, source: 'video' });
    }
  }
  const fields = ['Sub-location', 'Sublocation', 'Location', 'City', 'Province-State', 'State', 'Country', 'Country-PrimaryLocationName'];
  const names = fields.map((f) => entries.find(([k, v]) => k.split(':').pop() === f && typeof v === 'string' && !gpsPair(v))?.[1]?.trim()).filter(Boolean);
  return normalizeLocation({ name: [...new Set(names)].join(', '), source: 'iptc' });
}
export function locationFromSidecar(data) {
  for (const geo of [data?.geoDataExif, data?.geoData, data?.location]) {
    const point = coordinates(geo?.latitude, geo?.longitude);
    // Google Takeout writes all-zero placeholder objects for files without a location.
    if (point && (point.latitude !== 0 || point.longitude !== 0)) return normalizeLocation({ ...point, source: 'sidecar' });
  }
  return null;
}
