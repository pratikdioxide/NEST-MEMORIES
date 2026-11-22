// Generates src/data/library.json — demo albums, photos, lobby photos and comments.
// Run with: npm run data
import { writeFileSync } from 'node:fs';

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(20261122);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const between = (a, b) => Math.floor(a + rand() * (b - a + 1));
const pad = (n) => String(n).padStart(2, '0');
const sizes = [[1200, 800], [800, 1200], [1000, 1000], [1200, 900], [900, 1200], [1400, 800], [1200, 800]];
const captions = ['Golden hour', 'Almost missed this one', 'Everyone laughing', 'Blurry but perfect', 'The long way round', 'Best seat in the house', 'Snack break', 'Out of nowhere', 'Left this on the table', 'Wind everywhere', 'Same spot, new light', 'Group shot, finally'];
const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

let photoN = 0;
const photos = [];
const albums = [];

function addPhoto(albumId, dateStr) {
  photoN++;
  const [w, h] = pick(sizes);
  const seed = `nest-${photoN}-${between(10, 999)}`;
  const takenAt = `${dateStr}T${pad(between(6, 22))}:${pad(between(0, 59))}:00Z`;
  const p = {
    id: `p${String(photoN).padStart(4, '0')}`,
    albumId,
    src: `https://picsum.photos/seed/${seed}/${w}/${h}`,
    thumb: `https://picsum.photos/seed/${seed}/${Math.round(w / 4)}/${Math.round(h / 4)}`,
    w, h, takenAt,
    caption: rand() < 0.3 ? pick(captions) : '',
  };
  photos.push(p);
  return p;
}
function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const events = [
  [2024, 'Rooftop birthday', '03-09', 1, 12, 'Fairy lights, too much cake and a very windy terrace.'],
  [2024, 'Jaipur weekend', '05-18', 3, 16, 'Forts at sunrise, lassi at noon, a train back at midnight.'],
  [2024, 'Monsoon walks', '08-04', 1, 9, 'Puddles, umbrellas and one ruined pair of shoes.'],
  [2024, 'Diwali lights', '11-01', 2, 14, 'Diyas on every balcony.'],
  [2024, 'Winter bonfire', '12-21', 2, 11, 'Marshmallows and long shadows.'],
  [2025, 'Goa sunsets', '02-14', 5, 18, 'Five evenings, five different skies.'],
  [2025, 'Cousin’s wedding', '04-26', 3, 17, 'Three days of music, mehndi and group photos.'],
  [2025, 'Himalayan trek', '06-10', 7, 20, 'Seven days above the clouds.'],
  [2025, 'College reunion', '09-13', 1, 13, 'Ten years later, same old jokes.'],
  [2025, 'Lantern night', '11-08', 1, 10, 'Paper lanterns over the lake.'],
  [2026, 'Kite festival', '01-14', 1, 12, 'The whole sky was kites.'],
  [2026, 'Holi colours', '03-04', 1, 15, 'Nobody stayed clean.'],
  [2026, 'Lake weekend', '05-23', 3, 14, 'Slow mornings by the water.'],
  [2026, 'Cafe crawl', '08-15', 1, 9, 'Four cafes, one very full day.'],
  [2026, 'Dussehra night', '10-20', 1, 10, 'Fireworks and fairground rides.'],
];
events.forEach(([year, title, md, span, count, description], i) => {
  const date = `${year}-${md}`;
  const id = `e-${year}-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
  const album = { id, type: 'event', title, date, endDate: span > 1 ? addDays(date, span - 1) : null, description, cover: null, tint: i % 5 };
  albums.push(album);
  const list = [];
  for (let k = 0; k < count; k++) list.push(addPhoto(id, addDays(date, Math.min(span - 1, Math.floor((k / count) * span)))));
  album.cover = list[Math.floor(rand() * list.length)].id;
});

const days = [
  ['2024-01-22', 6], ['2024-04-02', 1], ['2024-07-16', 5], ['2024-10-09', 4],
  ['2025-01-07', 7], ['2025-03-19', 1], ['2025-07-27', 5], ['2025-10-02', 3],
  ['2026-02-09', 6], ['2026-04-17', 1], ['2026-06-30', 4], ['2026-09-05', 8], ['2026-11-12', 3],
];
days.forEach(([date, count], i) => {
  const wd = weekdays[new Date(date + 'T00:00:00Z').getUTCDay()];
  const id = `d-${date}`;
  const album = { id, type: 'day', title: count === 1 ? `${wd} single` : `${wd} snaps`, date, endDate: null, description: '', cover: null, tint: (i + 2) % 5 };
  albums.push(album);
  const list = [];
  for (let k = 0; k < count; k++) list.push(addPhoto(id, date));
  album.cover = list[0].id;
});

for (let k = 0; k < 18; k++) {
  const date = `2026-${pad(between(1, 11))}-${pad(between(1, 28))}`;
  addPhoto(null, date);
}

const albumTexts = ['Best weekend of the year.', 'We need to do this again.', 'Still can’t believe how good the light was.', 'Sending this one to everyone.', 'Re-watching this set at midnight.'];
const photoTexts = ['This one deserves a print.', 'Who took this?', 'Crop it tighter, it’ll look better.', 'The colours here are unreal.', 'Peak.', 'Making this the wallpaper.', 'Look at that sky.'];
const comments = [];
let cn = 0;
const addComment = (targetType, targetId, text, ref) => {
  cn++;
  comments.push({ id: `c${cn}`, targetType, targetId, author: 'Pratik', text, at: `${ref.slice(0, 10)}T${pad(between(8, 23))}:${pad(between(0, 59))}:00Z` });
};
albums.filter((a, i) => a.type === 'event' && i % 2 === 0).forEach((a) => addComment('album', a.id, pick(albumTexts), a.date));
const withAlbum = photos.filter((p) => p.albumId);
for (let k = 0; k < 28; k++) { const p = pick(withAlbum); addComment('photo', p.id, pick(photoTexts), p.takenAt); }

writeFileSync(new URL('../src/data/library.json', import.meta.url), JSON.stringify({ albums, photos, comments }));
console.log(`albums ${albums.length}, photos ${photos.length}, comments ${comments.length}`);
