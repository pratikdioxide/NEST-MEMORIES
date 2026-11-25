'use client';
import { createContext, useContext } from 'react';
import { coverScreen, armTransition } from './transition';

const Ctx = createContext(null);
/* The signed-in user ({ id, name, initial, role }) or null. */
export const useSession = () => useContext(Ctx);
export const SessionProvider = ({ user, children }) => <Ctx.Provider value={user}>{children}</Ctx.Provider>;

/* Clears the cookie, then does a full page load so nothing from the last user stays in memory.
   While that happens a flock of birds sweeps the screen from top-right to bottom-left; the login page then reveals itself the same way. */
let leaving = false;
export async function signOut() {
  if (leaving) return;
  leaving = true;
  const cover = coverScreen('down');
  try { await fetch('/api/logout', { method: 'POST' }); } catch (e) {}
  await cover;
  armTransition('down');
  window.location.assign('/login');
}