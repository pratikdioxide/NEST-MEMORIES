'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { USERS } from './users';

/* Name / email / icon that each person can change. Saved in this browser (same place as the library). */
const KEY = 'nest:profiles:v1';
export const ICONS = ['🐦', '🌿', '🌸', '🦋', '🌙', '☀️', '🔥', '🎧', '📷', '🧡', '🐱', '🌊'];
export const initialOf = (name) => (String(name || '').trim().slice(0, 1) || '?').toUpperCase();

function build(over) {
  const out = {};
  for (const id of Object.keys(USERS)) {
    const base = USERS[id];
    const o = (over && over[id]) || {};
    const name = String(o.name || '').trim() || base.name;
    out[id] = { ...base, name, initial: initialOf(name), email: o.email || '', icon: o.icon || '' };
  }
  return out;
}

const fallback = build(null);
const Ctx = createContext({ get: (id) => fallback[id] || null, update() {} });
export const useProfiles = () => useContext(Ctx);

export function ProfilesProvider({ children }) {
  const [over, setOver] = useState({});
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) { const d = JSON.parse(raw); if (d && typeof d === 'object') setOver(d); }
    } catch (e) {}
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (!loaded) return;
    try { localStorage.setItem(KEY, JSON.stringify(over)); } catch (e) {}
  }, [over, loaded]);

  const users = useMemo(() => build(over), [over]);
  const get = useCallback((id) => users[id] || null, [users]);
  const update = useCallback((id, patch) => {
    if (!USERS[id]) return;
    setOver((o) => ({ ...o, [id]: { ...(o[id] || {}), ...patch } }));
  }, []);
  const value = useMemo(() => ({ get, update }), [get, update]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
