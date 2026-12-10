'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { ThemeProvider } from '../core/theme';
import { StoreProvider } from '../core/store';
import { FacesProvider } from '../core/faces';
import { SessionProvider, signOut } from '../core/session';
import { ProfilesProvider, useProfiles } from '../core/profiles';
import { UIProvider, useUI } from '../core/ui';
import { USERS } from '../core/users';
import Nav from './Nav';
import Lightbox from './Lightbox';
import UploadDialog from './UploadDialog';
import GlobalDrop from './GlobalDrop';
import ToastHost from './ToastHost';
import ConfirmHost from './ConfirmHost';
import ThumbBackfill from './ThumbBackfill';
import NewDeviceBanner from './NewDeviceBanner';
import OfflineIndicator from './OfflineIndicator';
import { useServiceWorker } from '../core/usePWA';

/* Keeps the current device session + new-device alerts synced with the server and automatically logs out right at the 1-hour mark unless set to permanent. */
function SessionGuard({ session, setSession, setDeviceAlerts }) {
  const loggingOut = useRef(false);
  const check = useCallback(async () => {
    if (loggingOut.current) return;
    try {
      const r = await fetch('/api/sessions?status=1', { cache: 'no-store' });
      if (r.status === 401) {
        loggingOut.current = true;
        try { sessionStorage.removeItem('nest-bird'); } catch (e) {}
        signOut(true);
        return;
      }
      if (r.ok) {
        const d = await r.json().catch(() => null);
        if (d && 'session' in d) setSession(d.session);
        if (d && Array.isArray(d.alerts)) setDeviceAlerts(d.alerts);
      }
    } catch (e) {
      // Transient offline state: retry on next tick or focus.
    }
  }, [setSession, setDeviceAlerts]);

  useEffect(() => {
    check();
    const onFocus = () => { if (document.visibilityState === 'visible') check(); };
    const interval = setInterval(() => { if (document.visibilityState === 'visible') check(); }, 30000);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [check]);

  // Exact timer for the 1-hour expiry boundary (re-checks server in case the device was promoted to permanent).
  useEffect(() => {
    if (!session || session.isPermanent || !session.expiresAt) return undefined;
    const ms = new Date(session.expiresAt).getTime() - Date.now();
    const delay = Math.max(500, Math.min(ms + 500, 2147483000));
    const t = setTimeout(check, delay);
    return () => clearTimeout(t);
  }, [session?.isPermanent, session?.expiresAt, check]);

  return null;
}

/* The signed-in user, with any name / email / icon they have changed. */
function LiveSession({ userId, initialSession, children }) {
  const { get } = useProfiles();
  const [session, setSession] = useState(initialSession);
  const [deviceAlerts, setDeviceAlerts] = useState([]);
  return (
    <SessionProvider user={get(userId)} session={session} setSession={setSession} deviceAlerts={deviceAlerts} setDeviceAlerts={setDeviceAlerts}>
      <SessionGuard session={session} setSession={setSession} setDeviceAlerts={setDeviceAlerts} />
      {children}
    </SessionProvider>
  );
}

/* No browser right-click menu anywhere on the site (typing fields keep theirs so paste still works). */
function NoContextMenu() {
  useEffect(() => {
    const block = (e) => { if (e.target?.closest?.('input, textarea, [contenteditable="true"]')) return; e.preventDefault(); };
    document.addEventListener('contextmenu', block);
    return () => document.removeEventListener('contextmenu', block);
  }, []);
  return null;
}

function Overlays() {
  const { viewer, upload } = useUI();
  return (
    <>
      {viewer && <Lightbox />}
      {upload && <UploadDialog key={upload.key} />}
      <NoContextMenu />
      <GlobalDrop />
      <ToastHost />
      <ConfirmHost />
      <ThumbBackfill />
    </>
  );
}

export default function Shell({ userId, initialSession = null, hadCookie = false, children }) {
  useServiceWorker();
  const path = usePathname();
  const user = USERS[userId] || null;
  const onLogin = path === '/login';

  // Safety net: clears any expired/revoked cookie and redirects straight to /login.
  useEffect(() => {
    if (!user && !onLogin) {
      fetch('/api/logout', { method: 'POST' })
        .catch(() => {})
        .finally(() => { window.location.replace(hadCookie ? '/login?expired=1' : '/login'); });
    }
  }, [user, onLogin, hadCookie]);

  if (!user || onLogin) {
    return (
      <>
        <div className="bg-pattern" aria-hidden="true" />
        <OfflineIndicator />
        <main className="page page-auth">{onLogin ? children : null}</main>
      </>
    );
  }

  return (
    <ThemeProvider>
      <ProfilesProvider>
        <LiveSession userId={userId} initialSession={initialSession}>
          <StoreProvider>
            <FacesProvider>
              <UIProvider>
                <div className="bg-pattern" aria-hidden="true" />
                <Nav />
                <main className="page">
                  <OfflineIndicator />
                  <NewDeviceBanner />
                  {children}
                </main>
                <Overlays />
              </UIProvider>
            </FacesProvider>
          </StoreProvider>
        </LiveSession>
      </ProfilesProvider>
    </ThemeProvider>
  );
}