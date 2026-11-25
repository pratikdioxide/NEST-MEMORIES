'use client';
import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { ThemeProvider } from '../core/theme';
import { StoreProvider } from '../core/store';
import { SessionProvider } from '../core/session';
import { ProfilesProvider, useProfiles } from '../core/profiles';
import { UIProvider, useUI } from '../core/ui';
import { USERS } from '../core/users';
import Nav from './Nav';
import Lightbox from './Lightbox';
import UploadDialog from './UploadDialog';
import GlobalDrop from './GlobalDrop';
import ToastHost from './ToastHost';
import ThumbBackfill from './ThumbBackfill';
import { bootReveal } from '../core/transition';

/* The signed-in user, with any name / email / icon they have changed. */
function LiveSession({ userId, children }) {
  const { get } = useProfiles();
  return <SessionProvider user={get(userId)}>{children}</SessionProvider>;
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
      <ThumbBackfill />
    </>
  );
}

/* After a login / logout page load: lifts the curtain with the flock (see core/transition.js). */
function TransitionBoot() {
  useEffect(() => { bootReveal(); }, []);
  return null;
}

export default function Shell(props) {
  return (
    <>
      <TransitionBoot />
      <ShellInner {...props} />
    </>
  );
}

function ShellInner({ userId, children }) {
  const path = usePathname();
  const user = USERS[userId] || null;
  const onLogin = path === '/login';

  // Safety net: the middleware already redirects, this only covers a cookie that expires mid-session.
  useEffect(() => { if (!user && !onLogin) window.location.replace('/login'); }, [user, onLogin]);

  if (!user || onLogin) {
    return (
      <>
        <div className="bg-pattern" aria-hidden="true" />
        <main className="page page-auth">{onLogin ? children : null}</main>
      </>
    );
  }

  return (
    <ThemeProvider>
      <ProfilesProvider>
        <LiveSession userId={userId}>
          <StoreProvider>
            <UIProvider>
              <div className="bg-pattern" aria-hidden="true" />
              <Nav />
              <main className="page">{children}</main>
              <Overlays />
            </UIProvider>
          </StoreProvider>
        </LiveSession>
      </ProfilesProvider>
    </ThemeProvider>
  );
}