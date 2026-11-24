'use client';
import { useEffect, useRef, useState } from 'react';
import { useLibrary } from '../core/store';
import { useSession } from '../core/session';
import { isAdmin, ownerOf } from '../core/users';
import { grabPoster, uploadThumb } from '../core/media';

const KEY = 'nest-thumb-failed';
const readFailed = () => { try { return new Set(JSON.parse(localStorage.getItem(KEY) || '[]')); } catch (e) { return new Set(); } };
const saveFailed = (set) => { try { localStorage.setItem(KEY, JSON.stringify([...set].slice(-500))); } catch (e) { /* storage may be blocked */ } };

/* Every video should have a preview image, wherever it came from (website, Telegram, an old upload).
   When one has none, this makes a poster frame in the browser, stores it, and the tile switches to it. One video at a time, in the background.
   A video the browser can't decode is remembered and not tried again. */
export default function ThumbBackfill() {
  const { photos, ready, actions } = useLibrary();
  const me = useSession();
  const busy = useRef(false);
  const tried = useRef(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!ready || !me || busy.current) return;
    if (!tried.current) tried.current = readFailed();
    const admin = isAdmin(me);
    const next = photos.find((p) => p.kind === 'video' && !p.thumb && !tried.current.has(p.id) && (admin || ownerOf(p) === me.id));
    if (!next) return;
    busy.current = true;
    tried.current.add(next.id);
    (async () => {
      let ok = false;
      try {
        const r = await grabPoster(`/api/media/${next.id}`, 25000);
        if (r?.thumb) { actions.setThumb(next.id, await uploadThumb(r.thumb)); ok = true; }
      } catch (e) { /* try again another day */ }
      if (ok) tried.current.delete(next.id); else saveFailed(tried.current);
      busy.current = false;
      setTick((t) => t + 1);
    })();
  }, [photos, ready, me, actions, tick]);

  return null;
}