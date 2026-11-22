'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef } from 'react';
import seed from '../data/library.json';
import { uid, yearOf } from './utils';
import { useSession } from './session';
import { isAdmin, ownerOf } from './users';

const KEY = 'nest:library:v1';
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const Ctx = createContext(null);
export const useLibrary = () => useContext(Ctx);

const DEFAULT_PROFILE = { name: 'Pratik', email: 'pratik@nest.app', password: '' };
/* Built-in circle for Ashish: always present, always first (right after "All"). It also picks up everything Ashish adds. */
export const ASHISH_ID = 'c-ashish';
const withAshish = (list) => {
  const found = (list || []).find((c) => c.id === ASHISH_ID);
  const rest = (list || []).filter((c) => c.id !== ASHISH_ID);
  return [found ? { ...found, builtin: true } : { id: ASHISH_ID, name: 'Ashish', tint: 3, albumIds: [], builtin: true }, ...rest];
};
const initial = { albums: seed.albums, photos: seed.photos, comments: seed.comments, circles: withAshish(seed.circles), profile: DEFAULT_PROFILE, ready: false };

function reducer(state, a) {
  switch (a.type) {
    case 'hydrate': return { ...state, ...a.data, ready: true };
    case 'ready': return { ...state, ready: true };
    case 'reset': return { ...initial, profile: state.profile, ready: true };
    case 'updateProfile': return { ...state, profile: { ...state.profile, ...a.patch } };
    case 'addPhotos': return { ...state, photos: [...state.photos, ...a.photos] };
    case 'addAlbum': return { ...state, albums: [...state.albums, a.album] };
    case 'updateAlbum': return { ...state, albums: state.albums.map((x) => (x.id === a.id ? { ...x, ...a.patch } : x)) };
    case 'deleteAlbum': {
      const gone = new Set(state.photos.filter((p) => p.albumId === a.id).map((p) => p.id));
      return {
        ...state,
        albums: state.albums.filter((x) => x.id !== a.id),
        photos: a.keepPhotos
          ? state.photos.map((p) => (p.albumId === a.id ? { ...p, albumId: null } : p))
          : state.photos.filter((p) => p.albumId !== a.id),
        comments: state.comments.filter((c) => {
          if (c.targetType === 'album') return c.targetId !== a.id;
          return a.keepPhotos || !gone.has(c.targetId);
        }),
      };
    }
    case 'movePhotos': {
      const ids = new Set(a.ids);
      return { ...state, photos: state.photos.map((p) => (ids.has(p.id) ? { ...p, albumId: a.albumId } : p)) };
    }
    case 'deletePhotos': {
      const ids = new Set(a.ids);
      return {
        ...state,
        photos: state.photos.filter((p) => !ids.has(p.id)),
        comments: state.comments.filter((c) => !(c.targetType === 'photo' && ids.has(c.targetId))),
        albums: state.albums.map((al) => (ids.has(al.cover) ? { ...al, cover: null } : al)),
      };
    }
    case 'updatePhoto': return { ...state, photos: state.photos.map((p) => (p.id === a.id ? { ...p, ...a.patch } : p)) };
    case 'addCircle': return { ...state, circles: [...state.circles, a.circle] };
    case 'updateCircle': return { ...state, circles: state.circles.map((c) => (c.id === a.id ? { ...c, ...a.patch } : c)) };
    case 'deleteCircle': return a.id === ASHISH_ID ? state : { ...state, circles: state.circles.filter((c) => c.id !== a.id) };
    case 'addComment': return { ...state, comments: [...state.comments, a.comment] };
    case 'deleteComment': return { ...state, comments: state.comments.filter((c) => c.id !== a.id) };
    default: return state;
  }
}

export function StoreProvider({ children }) {
  const [state, dispatch] = useReducer(reducer, initial);
  const ref = useRef(state);
  ref.current = state;
  const user = useSession();
  const userRef = useRef(user);
  userRef.current = user;
  const uid_ = user?.id;
  const admin = isAdmin(user);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const data = JSON.parse(raw);
        if (Array.isArray(data.albums) && Array.isArray(data.photos) && Array.isArray(data.comments)) {
          dispatch({ type: 'hydrate', data: { albums: data.albums, photos: data.photos, comments: data.comments, ...(Array.isArray(data.circles) ? { circles: withAshish(data.circles) } : {}), profile: { ...DEFAULT_PROFILE, ...(data.profile || {}) } } });
          return;
        }
      }
    } catch (e) {}
    dispatch({ type: 'ready' });
  }, []);

  useEffect(() => {
    if (!state.ready) return;
    try {
      localStorage.setItem(KEY, JSON.stringify({ albums: state.albums, photos: state.photos, comments: state.comments, circles: state.circles, profile: state.profile }));
    } catch (e) {}
  }, [state.albums, state.photos, state.comments, state.circles, state.profile, state.ready]);

  /* Pratik (admin) sees everything. Anyone else only sees what they made (plus any photos inside their own events). */
  const visible = useMemo(() => {
    if (admin) return { albums: state.albums, photos: state.photos, comments: state.comments };
    const albums = state.albums.filter((a) => ownerOf(a) === uid_);
    const albumIds = new Set(albums.map((a) => a.id));
    const photos = state.photos.filter((p) => ownerOf(p) === uid_ || (p.albumId && albumIds.has(p.albumId)));
    const photoIds = new Set(photos.map((p) => p.id));
    const comments = state.comments.filter((c) => (c.targetType === 'album' ? albumIds.has(c.targetId) : photoIds.has(c.targetId)));
    return { albums, photos, comments };
  }, [admin, uid_, state.albums, state.photos, state.comments]);

  const derived = useMemo(() => {
    const photoMap = new Map(visible.photos.map((p) => [p.id, p]));
    const albumMap = new Map(visible.albums.map((a) => [a.id, a]));
    const byAlbum = new Map();
    const lobby = [];
    for (const p of visible.photos) {
      if (p.albumId && albumMap.has(p.albumId)) {
        if (!byAlbum.has(p.albumId)) byAlbum.set(p.albumId, []);
        byAlbum.get(p.albumId).push(p);
      } else lobby.push(p);
    }
    for (const list of byAlbum.values()) list.sort((a, b) => a.takenAt.localeCompare(b.takenAt));
    lobby.sort((a, b) => b.takenAt.localeCompare(a.takenAt));
    const commentCount = new Map();
    for (const c of visible.comments) {
      const k = c.targetType + ':' + c.targetId;
      commentCount.set(k, (commentCount.get(k) || 0) + 1);
    }
    const sorted = [...visible.albums].sort((a, b) => b.date.localeCompare(a.date));
    const events = sorted.filter((a) => a.type === 'event');
    const yearSet = new Set(visible.albums.map((a) => yearOf(a.date)));
    const years = [...yearSet].sort((a, b) => b - a).map((year) => {
      const inYear = sorted.filter((a) => yearOf(a.date) === year);
      const evs = inYear.filter((a) => a.type === 'event');
      const dayAlbums = inYear.filter((a) => a.type === 'day');
      const dayPhotos = dayAlbums.flatMap((a) => (byAlbum.get(a.id) || []).map((p) => ({ photo: p, album: a })));
      return { year, events: evs, dayAlbums, dayPhotos };
    });
    return { photoMap, albumMap, byAlbum, lobby, commentCount, sorted, events, years };
  }, [visible]);

  const actions = useMemo(() => ({
    uploadPhotos(files, dest) {
      const s = ref.current;
      const me = userRef.current?.id;
      let albumId = null;
      let takenAt = new Date().toISOString();
      if (dest.kind === 'event') {
        albumId = dest.albumId;
        const al = s.albums.find((x) => x.id === albumId);
        if (al) takenAt = al.date + 'T12:00:00Z';
      } else if (dest.kind === 'new') {
        albumId = uid('e-');
        takenAt = dest.date + 'T12:00:00Z';
        dispatch({ type: 'addAlbum', album: { id: albumId, type: 'event', title: dest.title || 'Untitled event', date: dest.date, endDate: null, description: dest.description || '', cover: null, tint: s.albums.length % 5, owner: me } });
      } else if (dest.kind === 'day') {
        takenAt = dest.date + 'T12:00:00Z';
        const existing = s.albums.find((x) => x.type === 'day' && x.date === dest.date && ownerOf(x) === ownerOf({ owner: me }));
        if (existing) albumId = existing.id;
        else {
          albumId = 'd-' + dest.date;
          if (s.albums.some((x) => x.id === albumId)) albumId = uid('d-');
          const wd = WEEKDAYS[new Date(dest.date + 'T00:00:00Z').getUTCDay()];
          dispatch({ type: 'addAlbum', album: { id: albumId, type: 'day', title: files.length === 1 ? `${wd} single` : `${wd} snaps`, date: dest.date, endDate: null, description: '', cover: null, tint: s.albums.length % 5, owner: me } });
        }
      }
      const photos = files.map((f, i) => ({
        id: uid('p'), albumId, src: f.src, thumb: f.src, w: f.w, h: f.h,
        takenAt: new Date(new Date(takenAt).getTime() + i * 1000).toISOString(), caption: '', owner: me,
      }));
      dispatch({ type: 'addPhotos', photos });
      const target = albumId ? s.albums.find((x) => x.id === albumId) : null;
      if (albumId && (!target || !target.cover)) dispatch({ type: 'updateAlbum', id: albumId, patch: { cover: photos[0].id } });
      return { albumId };
    },
    filePhotos(ids, dest) {
      const s = ref.current;
      const me = userRef.current?.id;
      let albumId = null;
      if (dest.kind === 'event') albumId = dest.albumId;
      else if (dest.kind === 'new') {
        albumId = uid('e-');
        dispatch({ type: 'addAlbum', album: { id: albumId, type: 'event', title: dest.title || 'Untitled event', date: dest.date, endDate: null, description: '', cover: null, tint: s.albums.length % 5, owner: me } });
      } else if (dest.kind === 'day') {
        const existing = s.albums.find((x) => x.type === 'day' && x.date === dest.date && ownerOf(x) === ownerOf({ owner: me }));
        if (existing) albumId = existing.id;
        else {
          albumId = 'd-' + dest.date;
          if (s.albums.some((x) => x.id === albumId)) albumId = uid('d-');
          const wd = WEEKDAYS[new Date(dest.date + 'T00:00:00Z').getUTCDay()];
          dispatch({ type: 'addAlbum', album: { id: albumId, type: 'day', title: ids.length === 1 ? `${wd} single` : `${wd} snaps`, date: dest.date, endDate: null, description: '', cover: null, tint: s.albums.length % 5, owner: me } });
        }
      }
      if (!albumId || !ids.length) return { albumId: null };
      dispatch({ type: 'movePhotos', ids, albumId });
      const target = s.albums.find((x) => x.id === albumId);
      if (!target || !target.cover) dispatch({ type: 'updateAlbum', id: albumId, patch: { cover: ids[0] } });
      return { albumId };
    },
    addAlbum: (album) => dispatch({ type: 'addAlbum', album: { id: uid('e-'), type: 'event', endDate: null, description: '', cover: null, tint: ref.current.albums.length % 5, owner: userRef.current?.id, ...album } }),
    updateAlbum: (id, patch) => dispatch({ type: 'updateAlbum', id, patch }),
    deleteAlbum: (id, keepPhotos) => dispatch({ type: 'deleteAlbum', id, keepPhotos }),
    movePhotos: (ids, albumId) => dispatch({ type: 'movePhotos', ids, albumId }),
    deletePhotos: (ids) => dispatch({ type: 'deletePhotos', ids }),
    updatePhoto: (id, patch) => dispatch({ type: 'updatePhoto', id, patch }),
    addCircle: (name, albumIds, tint = 0) => { const id = uid('c-'); dispatch({ type: 'addCircle', circle: { id, name, albumIds, tint } }); return id; },
    updateCircle: (id, patch) => dispatch({ type: 'updateCircle', id, patch }),
    deleteCircle: (id) => dispatch({ type: 'deleteCircle', id }),
    updateProfile: (patch) => dispatch({ type: 'updateProfile', patch }),
    addComment: (targetType, targetId, text) => dispatch({ type: 'addComment', comment: { id: uid('c'), targetType, targetId, author: userRef.current?.name || ref.current.profile?.name || 'Pratik', authorId: userRef.current?.id, text, at: new Date().toISOString() } }),
    deleteComment: (id) => dispatch({ type: 'deleteComment', id }),
    reset: () => { try { localStorage.removeItem(KEY); } catch (e) {} dispatch({ type: 'reset' }); },
  }), []);

  const value = useMemo(() => ({ ...state, albums: visible.albums, photos: visible.photos, comments: visible.comments, ...derived, actions }), [state, visible, derived, actions]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
