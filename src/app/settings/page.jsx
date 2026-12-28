'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Icon from '../../components/Icon';
import SettingsSkeleton from '../../components/skeletons/SettingsSkeleton';
import UserCircle from '../../components/UserCircle';
import StorageStats from '../../components/StorageStats';
import DuplicateMediaCard from '../../components/DuplicateMediaCard';
import VideoPreviewsCard from '../../components/VideoPreviewsCard';
import VideoThumbsCard from '../../components/VideoThumbsCard';
import LoginHistoryTab from '../../components/LoginHistoryTab';
import AppearanceTab from '../../components/AppearanceTab';
import DeletedTab from '../../components/DeletedTab';
import VaultTab from '../../components/VaultTab';
import { useSession, signOut } from '../../core/session';
import { isAdmin, USER_LIST } from '../../core/users';
import { initialOf, resizeImage, useProfiles } from '../../core/profiles';
import { useUI } from '../../core/ui';
import { useLibrary } from '../../core/store';
import { useBinCount } from '../../core/binCount';

const SETTINGS_GROUPS = [
  {
    group: 'Account',
    items: [
      { id: 'profile', label: 'Profile', shortLabel: 'Profile', icon: 'user', desc: 'Name, photo and account role' },
      { id: 'login', label: 'Login & History', shortLabel: 'Login & History', icon: 'shield', desc: 'Devices & 1h auto-logout' },
      { id: 'vault', label: 'Private Vault', shortLabel: 'Private Vault', icon: 'lock', desc: 'PIN-locked hidden photos' },
    ],
  },
  {
    group: 'Your nest',
    items: [
      { id: 'storage', label: 'Storage', shortLabel: 'Storage', icon: 'layers', desc: 'Space by person and year' },
      { id: 'cloud', label: 'Cloud & Servers', shortLabel: 'Servers', icon: 'server', desc: 'Render, Telegram, B2 & Neon', href: '/settings/cloud', adminOnly: true },
      { id: 'appearance', label: 'Appearance', shortLabel: 'Theme', icon: 'sun', desc: 'Light or dark monochrome look' },
      { id: 'deleted', label: 'Recently deleted', shortLabel: 'Deleted', icon: 'trash', desc: 'Items kept for 30 days' },
    ],
  },
];

const ALL_TABS = SETTINGS_GROUPS.flatMap((g) => g.items);
const VALID_TABS = new Set(ALL_TABS.filter((t) => !t.href).map((t) => t.id));

/* Name and photo. Everyone edits their own; the admin can also edit Ashish. Saved in the database. */
function AccountCard() {
  const me = useSession();
  const { get, update } = useProfiles();
  const admin = isAdmin(me);
  const [targetId, setTargetId] = useState(me.id);
  const target = get(targetId);
  const [draft, setDraft] = useState({ name: target.name, email: target.email || '', image: target.image || '' });
  const [saved, setSaved] = useState(false);
  const [photoErr, setPhotoErr] = useState('');
  const fileRef = useRef(null);

  useEffect(() => { setDraft({ name: target.name, email: target.email || '', image: target.image || '' }); setSaved(false); }, [targetId, target.name, target.email, target.image]);
  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(false), 2600);
    return () => clearTimeout(t);
  }, [saved]);

  const valid = draft.name.trim().length > 0;
  const dirty = draft.name.trim() !== target.name || draft.image !== (target.image || '');
  const editingOther = targetId !== me.id;

  const takePhoto = async (file) => {
    if (!file) return;
    if (!file.type || !file.type.startsWith('image/')) { setPhotoErr('Please choose an image file.'); return; }
    try {
      const image = await resizeImage(file, 256);
      setDraft((d) => ({ ...d, image }));
      setPhotoErr('');
    } catch (err) { setPhotoErr('Could not read that image. Try a JPG or PNG.'); }
  };
  const pickPhoto = (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    takePhoto(file);
  };

  /* Drag & drop an image anywhere on the page, or paste one with Ctrl/Cmd + V.
     Handled in the capture phase so the page-wide "Add memories" drop/paste handler stays out of the way. */
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  useEffect(() => {
    const hasFiles = (e) => !!e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
    const onEnter = (e) => { if (!hasFiles(e)) return; e.stopPropagation(); depth.current += 1; setOver(true); };
    const onLeave = (e) => { if (!hasFiles(e)) return; e.stopPropagation(); depth.current = Math.max(0, depth.current - 1); if (!depth.current) setOver(false); };
    const onOver = (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.stopPropagation(); };
    const onDrop = (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); e.stopPropagation();
      depth.current = 0; setOver(false);
      const files = [...e.dataTransfer.files];
      takePhoto(files.find((f) => f.type.startsWith('image/')) || files[0]);
    };
    const onPaste = (e) => {
      const it = [...(e.clipboardData?.items || [])].find((x) => x.kind === 'file' && x.type.startsWith('image/'));
      if (!it) return; // plain text pastes (the name field) are left alone
      e.preventDefault(); e.stopPropagation();
      takePhoto(it.getAsFile());
    };
    const o = { capture: true };
    window.addEventListener('dragenter', onEnter, o);
    window.addEventListener('dragleave', onLeave, o);
    window.addEventListener('dragover', onOver, o);
    window.addEventListener('drop', onDrop, o);
    window.addEventListener('paste', onPaste, o);
    return () => {
      window.removeEventListener('dragenter', onEnter, o);
      window.removeEventListener('dragleave', onLeave, o);
      window.removeEventListener('dragover', onOver, o);
      window.removeEventListener('drop', onDrop, o);
      window.removeEventListener('paste', onPaste, o);
    };
  }); // eslint-disable-line

  const save = (e) => {
    e.preventDefault();
    if (!valid || !dirty) return;
    update(targetId, { name: draft.name.trim(), email: target.email || '', image: draft.image });
    setSaved(true);
  };

  return (
    <section className="card-a m-profile m-account2">
      <span className={`ucircle xl u-${targetId} ${draft.image ? 'has-image' : ''}`} aria-hidden="true">{draft.image ? <img src={draft.image} alt="" draggable={false} /> : initialOf(draft.name)}</span>
      <form onSubmit={save} style={{ display: 'contents' }}>
        <div className="m-profile-body">
          <div className="m-account2-top">
            <div>
              <h2>{editingOther ? `${target.name}’s profile` : 'Your profile'}</h2>
              <p className="card-sub" style={{ marginBottom: 0 }}>{target.role === 'admin' ? 'Admin · you can see everything in the nest.' : 'Member · sees what they add.'}</p>
            </div>
            {admin && (
              <div className="seg sh-seg-compact" role="group" aria-label="Whose profile">
                {USER_LIST.map((u) => (
                  <button key={u.id} type="button" className={targetId === u.id ? 'on' : ''} aria-pressed={targetId === u.id} onClick={() => setTargetId(u.id)}>
                    <UserCircle user={u.id} size="xs" />
                    <span className="sh-seg-lbl">{get(u.id).name}{u.id === me.id ? ' (you)' : ''}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="m-profile-fields m-profile-fields2">
            <label className="lbl"><span className="row-wrap" style={{ gap: 5 }}><Icon name="user" size={13} />Name</span>
              <input className="field" value={draft.name} maxLength={30} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Name" autoComplete="off" /></label>
          </div>

          <div className="lbl" style={{ marginTop: 14 }}>
            <span className="row-wrap" style={{ gap: 5, color: 'var(--muted)' }}><Icon name="image" size={13} />Profile photo</span>
            <div className="photo-pick" style={over ? { outline: '2px dashed var(--terra)', outlineOffset: 6, borderRadius: 14, background: 'var(--terra-soft)' } : undefined}>
              <input ref={fileRef} type="file" accept="image/*" onChange={pickPhoto} className="sr-only" tabIndex={-1} aria-hidden="true" />
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => fileRef.current && fileRef.current.click()}><Icon name="upload" size={15} />{draft.image ? 'Change photo' : 'Upload photo'}</button>
              {draft.image && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setDraft({ ...draft, image: '' }); setPhotoErr(''); }}>Remove</button>}
              <span className="hint" style={{ margin: 0 }}>{photoErr || (editingOther ? `Photo shown for ${target.name}.` : 'Shown instead of your initial.') + ' Drop or paste (Ctrl+V) an image here.'}</span>
            </div>
          </div>

          <div className="m-profile-actions">
            <button type="submit" className="btn btn-primary btn-sm" disabled={!valid || !dirty}>Save profile</button>
            {saved && <span className="m-profile-saved"><Icon name="check" size={14} strokeWidth={2.6} /> Saved</span>}
            <button type="button" className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={() => signOut(false)}><Icon name="logout" size={16} />Sign out</button>
          </div>
          <p className="hint" style={{ marginTop: 10 }}>Saved to your nest, so it shows on every device.</p>
        </div>
      </form>
    </section>
  );
}

/* Skeleton until the library has loaded, then the real page (kept apart so the page's own hooks only run once there is data). */
export default function SettingsPage() {
  const { ready } = useLibrary();
  return ready ? <SettingsContent /> : <SettingsSkeleton />;
}

function SettingsContent() {
  const me = useSession();
  const admin = isAdmin(me);
  const { openUpload } = useUI();
  const binCount = useBinCount();
  const [tab, setTab] = useState('profile');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [activeDevicesCount, setActiveDevicesCount] = useState(null);
  const [vaultCount, setVaultCount] = useState(0);
  const [railOpen, setRailOpen] = useState(false);
  const [headerSlotEl, setHeaderSlotEl] = useState(null);
  const [mobileHeaderSlotEl, setMobileHeaderSlotEl] = useState(null);
  const suppressRailRef = useRef(false);

  // Sync initial tab & browser back/forward from URL query (?tab=login | profile | vault | storage | appearance | deleted)
  useEffect(() => {
    const syncFromUrl = () => {
      try {
        const q = new URLSearchParams(window.location.search).get('tab');
        if (q && VALID_TABS.has(q)) {
          setTab(q);
          setMobileOpen(true);
        } else {
          setMobileOpen(false);
        }
      } catch (e) {}
    };
    syncFromUrl();
    window.addEventListener('popstate', syncFromUrl);
    return () => window.removeEventListener('popstate', syncFromUrl);
  }, []);

  // Load initial active device & vault counts quietly so menu badges show right away.
  useEffect(() => {
    let live = true;
    fetch('/api/sessions', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (live && d?.sessions) {
          setActiveDevicesCount(d.sessions.filter((s) => s.active).length);
        }
      })
      .catch(() => {});
    fetch('/api/vault', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (live && d && typeof d.count === 'number') {
          setVaultCount(d.count);
        }
      })
      .catch(() => {});
    return () => { live = false; };
  }, []);

  const pickTab = useCallback((next, e) => {
    const isMobile = typeof window !== 'undefined' && window.innerWidth <= 900;
    const enteringDetail = isMobile && !mobileOpen;
    setTab(next);
    setMobileOpen(true);
    if (!isMobile) {
      // Close the hover rail right after picking a tab until the cursor leaves and re-enters.
      suppressRailRef.current = true;
      setRailOpen(false);
      e?.currentTarget?.blur?.();
    }
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', next);
      if (enteringDetail) {
        window.history.pushState({ settingsTab: next }, '', url.toString());
      } else {
        window.history.replaceState(null, '', url.toString());
      }
      if (isMobile) window.scrollTo({ top: 0, behavior: 'auto' });
    } catch (err) {}
  }, [mobileOpen]);

  const goBackToMenu = useCallback(() => {
    setMobileOpen(false);
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('tab');
      window.history.replaceState(null, '', url.toString());
      window.scrollTo({ top: 0, behavior: 'auto' });
    } catch (e) {}
  }, []);

  const countFor = (id) => {
    if (id === 'login' && activeDevicesCount !== null) return activeDevicesCount;
    if (id === 'vault' && vaultCount > 0) return vaultCount;
    if (id === 'deleted' && binCount > 0) return binCount;
    return null;
  };

  const handleRailEnter = () => {
    if (typeof window !== 'undefined' && window.innerWidth <= 900) return;
    if (!suppressRailRef.current) setRailOpen(true);
  };

  const handleRailLeave = () => {
    suppressRailRef.current = false;
    setRailOpen(false);
  };

  const handleRailFocus = () => {
    if (typeof window !== 'undefined' && window.innerWidth <= 900) return;
    if (!suppressRailRef.current) setRailOpen(true);
  };

  const handleRailBlur = (e) => {
    if (!e.currentTarget.contains(e.relatedTarget)) {
      suppressRailRef.current = false;
      setRailOpen(false);
    }
  };

  const currentTabMeta = ALL_TABS.find((t) => t.id === tab) || ALL_TABS[0];

  return (
    <div className={`manage sh-page ${mobileOpen ? 'is-mobile-detail' : 'is-mobile-menu'} ${railOpen ? 'is-rail-open' : ''}`}>
      <header className="ap-head sh-page-head">
        <div>
          <p className="eyebrow">Your nest</p>
          <h1>
            Settings
            {tab === 'vault' && <span className="sh-title-sub"> - Private Vault</span>}
          </h1>
          <p>
            {tab === 'vault'
              ? 'PIN-protected photos and videos hidden from your library and other accounts.'
              : 'Manage your profile, logged-in devices, storage and preferences.'}
          </p>
        </div>
        <div className="sh-head-right">
          {tab !== 'vault' ? (
            <button type="button" className="btn btn-primary btn-sm sh-add-btn" onClick={() => openUpload({})}>
              <Icon name="plus" size={16} strokeWidth={2.3} />Add photos
            </button>
          ) : (
            <div ref={setHeaderSlotEl} className="sh-vault-head-slot" />
          )}
        </div>
      </header>

      {/* Mobile detail top bar with Back button (hidden on desktop > 900px) */}
      <div className="sh-mobile-back">
        <button type="button" className="sh-back-btn" onClick={goBackToMenu} aria-label="Back to Settings">
          <Icon name="left" size={18} strokeWidth={2.3} />
          <span>Settings</span>
        </button>
        <div className="sh-mobile-back-right">
          <span className="sh-back-current">{currentTabMeta.label}</span>
          {tab === 'vault' && <div ref={setMobileHeaderSlotEl} className="sh-vault-mobile-slot" />}
        </div>
      </div>

      {/* Desktop single-column content + fixed collapsible right rail that shifts the page left smoothly */}
      <div className="sh-shell">
        <div className="sh-content" role="tabpanel" id={`sh-panel-${tab}`} aria-labelledby={`sh-tab-${tab}`}>
          {tab === 'profile' && <AccountCard />}
          {tab === 'login' && <LoginHistoryTab onActiveCountChange={setActiveDevicesCount} />}
          {tab === 'vault' && (
            <VaultTab
              embedded
              onCountChange={setVaultCount}
              headerSlotEl={headerSlotEl}
              mobileHeaderSlotEl={mobileHeaderSlotEl}
            />
          )}
          {tab === 'storage' && (<><StorageStats /><DuplicateMediaCard /><VideoThumbsCard /><VideoPreviewsCard /></>)}
          {tab === 'appearance' && <AppearanceTab />}
          {tab === 'deleted' && <DeletedTab />}
        </div>

        <div className="sh-rail-slot">
          <nav
            className={`sh-rail ${railOpen ? 'is-open' : ''}`}
            aria-label="Settings menu"
            onMouseEnter={handleRailEnter}
            onMouseLeave={handleRailLeave}
            onFocus={handleRailFocus}
            onBlur={handleRailBlur}
          >
            <div role="tablist" aria-orientation="vertical" aria-label="Settings categories" className="sh-rail-groups">
              {SETTINGS_GROUPS.map((grp) => (
                <div key={grp.group} className="sh-group">
                  <p className="sh-group-title">
                    <span className="sh-group-title-txt">{grp.group}</span>
                  </p>
                  {grp.items.filter((t) => !t.adminOnly || admin).map((t) => {
                    const on = tab === t.id;
                    const cnt = countFor(t.id);
                    if (t.href) {
                      return (
                        <Link
                          key={t.id}
                          href={t.href}
                          aria-label={t.label}
                          className="sh-nav-btn"
                        >
                          <span className="sh-nav-ico" aria-hidden="true">
                            <Icon name={t.icon} size={18} strokeWidth={2} />
                          </span>
                          <span className="sh-nav-text">
                            <strong>{t.label}</strong>
                            <small>{t.desc}</small>
                          </span>
                          <span className="sh-nav-chev" aria-hidden="true">
                            <Icon name="right" size={16} strokeWidth={2.2} />
                          </span>
                        </Link>
                      );
                    }
                    return (
                      <button
                        key={t.id}
                        type="button"
                        role="tab"
                        id={`sh-tab-${t.id}`}
                        aria-selected={on}
                        aria-controls={`sh-panel-${t.id}`}
                        aria-label={t.label}
                        className={`sh-nav-btn ${on ? 'on' : ''}`}
                        onClick={(e) => pickTab(t.id, e)}
                      >
                        <span className="sh-nav-ico" aria-hidden="true">
                          <Icon name={t.icon} size={18} strokeWidth={2} />
                          {cnt !== null && cnt > 0 && <span className="sh-nav-dot" />}
                        </span>
                        <span className="sh-nav-text">
                          <strong>{t.label}</strong>
                          <small>{t.desc}</small>
                        </span>
                        {cnt !== null && <span className="sh-nav-count">{cnt}</span>}
                        <span className="sh-nav-chev" aria-hidden="true">
                          <Icon name="right" size={16} strokeWidth={2.2} />
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </nav>
        </div>
      </div>
    </div>
  );
}