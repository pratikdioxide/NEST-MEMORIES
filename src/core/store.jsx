'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef } from 'react';
import { uid, yearOf } from './utils';
import { useSession } from './session';
import { isAdmin, ownerOf } from './users';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const Ctx = createContext(null);
export const useLibrary = () => useContext(Ctx);

/* Built-in circle for Ashish: always present, always first (right after "All"). It also picks up everything Ashish adds. */
export const ASHISH_ID = 'c-ashish';
const withAshish = (list) => {
  const found = (list || []).find((c) => c.id === ASHISH_ID);
  const rest = (list || []).filter((c) => c.id !== ASHISH_ID);
  return [found ? { ...found, builtin: true } : { id: ASHISH_ID, name: 'Ashish', tint: 3, albumIds: [], builtin: true }, ...rest];
};
/* Nothing is bundled with the app: everything comes from Neon (rows) and Telegram (the actual photos and videos). */
const initial = { albums: [], photos: [], comments: [], circles: withAshish([]), ready: false, error: '' };

function reducer(state, a) {
  switch (a.type) {
    case 'hydrate': return { ...state, ...a.data, circles: withAshish(a.data.circles), ready: true, error: '' };
    case 'failed': return { ...state, ready: true, error: a.error };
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
    case 'sharePhotos': {
      const ids = new Set(a.ids);
      return { ...state, photos: state.photos.map((p) => {
        if (!ids.has(p.id)) return p;
        const cur = p.sharedWith || [];
        return { ...p, sharedWith: a.shared === false ? cur.filter((x) => x !== a.userId) : [...new Set([...cur, a.userId])] };
      }) };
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

  /* ---- server sync: load from Neon, then send every change as a small "op" (in order, one at a time) ---- */
  const pending = useRef(0);
  const chain = useRef(Promise.resolve());
  const lastJson = useRef('');
  const failedOnce = useRef(false);

  const load = useCallback(async (silent) => {
    try {
      const res = await fetch('/api/library', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not load your library.');
      const j = JSON.stringify(data);
      if (j === lastJson.current && silent) return;
      lastJson.current = j;
      dispatch({ type: 'hydrate', data });
    } catch (e) {
      if (!silent) dispatch({ type: 'failed', error: e.message || 'Could not load your library.' });
    }
  }, []);

  useEffect(() => { load(false); }, [load]);
  useEffect(() => {
    const refresh = () => { if (pending.current === 0 && document.visibilityState === 'visible') load(true); };
    const t = setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', refresh); };
  }, [load]);

  const sendRef = useRef(null);
  sendRef.current = (op) => {
    pending.current += 1;
    chain.current = chain.current
      .then(() => fetch('/api/ops', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ops: [op] }) }))
      .then((r) => { if (!r.ok) throw new Error('save-failed'); })
      .catch(() => { failedOnce.current = true; })
      .finally(() => {
        pending.current -= 1;
        if (pending.current === 0 && failedOnce.current) {
          failedOnce.current = false;
          load(false).then(() => dispatch({ type: 'failed', error: 'A change could not be saved, so your library was reloaded from the server.' }));
        }
      });
  };

  /* Pratik (admin) sees everything. Anyone else only sees what they made (plus any photos inside their own events). */
  const visible = useMemo(() => {
    if (admin) return { albums: state.albums, photos: state.photos, comments: state.comments };
    const albums = state.albums.filter((a) => ownerOf(a) === uid_);
    const albumIds = new Set(albums.map((a) => a.id));
    const photos = state.photos.filter((p) => ownerOf(p) === uid_ || (p.albumId && albumIds.has(p.albumId)) || (p.sharedWith || []).includes(uid_));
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

  const actions = useMemo(() => {
    const act = (a) => { dispatch(a); sendRef.current(a); };
    return {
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
        act({ type: 'addAlbum', album: { id: albumId, type: 'event', title: dest.title || 'Untitled event', date: dest.date, endDate: null, description: dest.description || '', cover: null, tint: s.albums.length % 5, owner: me } });
      } else if (dest.kind === 'day') {
        takenAt = dest.date + 'T12:00:00Z';
        const existing = s.albums.find((x) => x.type === 'day' && x.date === dest.date && ownerOf(x) === ownerOf({ owner: me }));
        if (existing) albumId = existing.id;
        else {
          albumId = 'd-' + dest.date;
          if (s.albums.some((x) => x.id === albumId)) albumId = uid('d-');
          const wd = WEEKDAYS[new Date(dest.date + 'T00:00:00Z').getUTCDay()];
          act({ type: 'addAlbum', album: { id: albumId, type: 'day', title: files.length === 1 ? `${wd} single` : `${wd} snaps`, date: dest.date, endDate: null, description: '', cover: null, tint: s.albums.length % 5, owner: me } });
        }
      }
      /* `files` are items already stored in Telegram: { tgMsgId, thumbMsgId, kind, mime, name, size, w, h, duration } */
      const photos = files.map((f, i) => {
        const id = uid('p');
        return {
          id, albumId, kind: f.kind, mime: f.mime, name: f.name, size: f.size, w: f.w, h: f.h, duration: f.duration ?? null,
          tgMsgId: f.tgMsgId, thumbMsgId: f.thumbMsgId || null,
          src: `/api/media/${id}`, thumb: f.thumbMsgId ? `/api/media/${id}?thumb=1` : null,
          takenAt: new Date(new Date(takenAt).getTime() + i * 1000).toISOString(), caption: '', owner: me,
        };
      });
      act({ type: 'addPhotos', photos });
      const target = albumId ? s.albums.find((x) => x.id === albumId) : null;
      if (albumId && (!target || !target.cover)) act({ type: 'updateAlbum', id: albumId, patch: { cover: photos[0].id } });
      return { albumId };
    },
    filePhotos(ids, dest) {
      const s = ref.current;
      const me = userRef.current?.id;
      let albumId = null;
      if (dest.kind === 'event') albumId = dest.albumId;
      else if (dest.kind === 'new') {
        albumId = uid('e-');
        act({ type: 'addAlbum', album: { id: albumId, type: 'event', title: dest.title || 'Untitled event', date: dest.date, endDate: null, description: '', cover: null, tint: s.albums.length % 5, owner: me } });
      } else if (dest.kind === 'day') {
        const existing = s.albums.find((x) => x.type === 'day' && x.date === dest.date && ownerOf(x) === ownerOf({ owner: me }));
        if (existing) albumId = existing.id;
        else {
          albumId = 'd-' + dest.date;
          if (s.albums.some((x) => x.id === albumId)) albumId = uid('d-');
          const wd = WEEKDAYS[new Date(dest.date + 'T00:00:00Z').getUTCDay()];
          act({ type: 'addAlbum', album: { id: albumId, type: 'day', title: ids.length === 1 ? `${wd} single` : `${wd} snaps`, date: dest.date, endDate: null, description: '', cover: null, tint: s.albums.length % 5, owner: me } });
        }
      }
      if (!albumId || !ids.length) return { albumId: null };
      act({ type: 'movePhotos', ids, albumId });
      const target = s.albums.find((x) => x.id === albumId);
      if (!target || !target.cover) act({ type: 'updateAlbum', id: albumId, patch: { cover: ids[0] } });
      return { albumId };
    },
    addAlbum: (album) => act({ type: 'addAlbum', album: { id: uid('e-'), type: 'event', endDate: null, description: '', cover: null, tint: ref.current.albums.length % 5, owner: userRef.current?.id, ...album } }),
    updateAlbum: (id, patch) => act({ type: 'updateAlbum', id, patch }),
    deleteAlbum: (id, keepPhotos) => act({ type: 'deleteAlbum', id, keepPhotos }),
    movePhotos: (ids, albumId) => act({ type: 'movePhotos', ids, albumId }),
    deletePhotos: (ids) => act({ type: 'deletePhotos', ids }),
    sharePhotos: (ids, userId, shared = true) => act({ type: 'sharePhotos', ids, userId, shared }),
    updatePhoto: (id, patch) => act({ type: 'updatePhoto', id, patch }),
    addCircle: (name, albumIds, tint = 0) => { const id = uid('c-'); act({ type: 'addCircle', circle: { id, name, albumIds, tint } }); return id; },
    updateCircle: (id, patch) => act({ type: 'updateCircle', id, patch }),
    deleteCircle: (id) => act({ type: 'deleteCircle', id }),
    addComment: (targetType, targetId, text) => act({ type: 'addComment', comment: { id: uid('c'), targetType, targetId, author: userRef.current?.name || 'Pratik', authorId: userRef.current?.id, text, at: new Date().toISOString() } }),
    deleteComment: (id) => act({ type: 'deleteComment', id }),
    };
  }, []);

  const value = useMemo(() => ({ ...state, albums: visible.albums, photos: visible.photos, comments: visible.comments, ...derived, actions, refresh: () => load(true) }), [state, visible, derived, actions, load]);
  return (
    <Ctx.Provider value={value}>
      {children}
      {state.error && state.ready && (
        <div className="sync-toast" role="alert">
          <span>{state.error}</span>
          <button type="button" onClick={() => load(false)}>Retry</button>
        </div>
      )}
    </Ctx.Provider>
  );
}
