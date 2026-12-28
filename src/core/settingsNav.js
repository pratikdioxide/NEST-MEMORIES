export const SETTINGS_GROUPS = [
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
      { id: 'cloud', label: 'Cloud & Servers', shortLabel: 'Servers', icon: 'server', desc: 'Backblaze, Render, TG & Neon', href: '/settings/cloud', adminOnly: true },
      { id: 'appearance', label: 'Appearance', shortLabel: 'Theme', icon: 'sun', desc: 'Light or dark monochrome look' },
      { id: 'deleted', label: 'Recently deleted', shortLabel: 'Deleted', icon: 'trash', desc: 'Items kept for 30 days' },
    ],
  },
];

export const ALL_SETTINGS_TABS = SETTINGS_GROUPS.flatMap((g) => g.items);
export const VALID_SETTINGS_TABS = new Set(ALL_SETTINGS_TABS.filter((t) => !t.href).map((t) => t.id));
