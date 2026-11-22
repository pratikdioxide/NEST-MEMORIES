'use client';
import { ThemeProvider } from '../lib/theme';
import { StoreProvider } from '../lib/store';
import { UIProvider, useUI } from '../lib/ui';
import Nav from './Nav';
import Lightbox from './Lightbox';
import UploadDialog from './UploadDialog';

function Overlays() {
  const { viewer, upload } = useUI();
  return (
    <>
      {viewer && <Lightbox />}
      {upload && <UploadDialog key={upload.key} />}
    </>
  );
}

export default function Shell({ children }) {
  return (
    <ThemeProvider>
      <StoreProvider>
        <UIProvider>
          <div className="bg-pattern" aria-hidden="true" />
          <Nav />
          <main className="page">{children}</main>
          <Overlays />
        </UIProvider>
      </StoreProvider>
    </ThemeProvider>
  );
}
