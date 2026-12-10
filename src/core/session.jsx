'use client';
import { createContext, useContext } from 'react';

const Ctx = createContext(null);
const MetaCtx = createContext({ session: null, setSession() {}, deviceAlerts: [], setDeviceAlerts() {} });

/* The signed-in user ({ id, name, initial, role }) or null. */
export const useSession = () => useContext(Ctx);
export const useSessionMeta = () => useContext(MetaCtx);

export const SessionProvider = ({ user, session = null, setSession = () => {}, deviceAlerts = [], setDeviceAlerts = () => {}, children }) => (
  <Ctx.Provider value={user}>
    <MetaCtx.Provider value={{ session, setSession, deviceAlerts, setDeviceAlerts }}>{children}</MetaCtx.Provider>
  </Ctx.Provider>
);

/* Clears the cookie and marks the current device session logged out in DB, then reloads /login. */
export async function signOut(expired = false) {
  try { await fetch('/api/logout', { method: 'POST' }); } catch (e) {}
  window.location.assign(expired ? '/login?expired=1' : '/login');
}