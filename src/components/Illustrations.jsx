// Hand-built SVG illustrations. Colours come from CSS variables so they follow the theme.
export function NestIllustration({ className = '' }) {
  const o = 'var(--line-strong)';
  return (
    <svg viewBox="0 0 240 170" className={className} fill="none" aria-hidden="true">
      <ellipse cx="120" cy="154" rx="86" ry="9" fill={o} opacity=".12" />
      <g stroke={o} strokeWidth="3" strokeLinejoin="round">
        <rect x="52" y="44" width="52" height="64" rx="14" transform="rotate(-12 78 76)" fill="var(--sky)" />
        <rect x="100" y="28" width="56" height="70" rx="16" transform="rotate(4 128 63)" fill="var(--pink)" />
        <rect x="150" y="46" width="48" height="60" rx="14" transform="rotate(14 174 76)" fill="var(--sun)" />
      </g>
      <g stroke={o} strokeWidth="2.5" strokeLinecap="round">
        <circle cx="78" cy="68" r="6" fill="#fff" />
        <circle cx="128" cy="54" r="6" fill="#fff" />
        <circle cx="176" cy="70" r="6" fill="#fff" />
      </g>
      <path d="M26 100c10 38 42 54 94 54s84-16 94-54c-30 14-62 20-94 20S56 114 26 100z" fill="var(--orange)" stroke={o} strokeWidth="3" strokeLinejoin="round" />
      <g stroke={o} strokeWidth="2.5" strokeLinecap="round">
        <path d="M34 112c30 18 60 24 86 24s56-6 86-24" />
        <path d="M50 132c24 10 46 14 70 14s46-4 70-14" />
        <path d="M70 104c-8 10-6 22 4 30M120 120c-6 8-6 18 0 26M168 106c8 8 8 20 0 28" />
      </g>
    </svg>
  );
}

export function Squiggle({ className = '', color = 'var(--terra)' }) {
  return (
    <svg viewBox="0 0 120 20" className={className} fill="none" aria-hidden="true">
      <path d="M3 10c8-12 14-12 22 0s14 12 22 0 14-12 22 0 14 12 22 0 14-12 22 0" stroke={color} strokeWidth="5" strokeLinecap="round" />
    </svg>
  );
}

export function Burst({ className = '', color = 'var(--ochre)' }) {
  return (
    <svg viewBox="0 0 60 60" className={className} aria-hidden="true">
      <path d="M30 3l5.6 11.4 12.5-3.5-3.5 12.5L57 30l-12.4 6.6 3.5 12.5-12.5-3.5L30 57l-5.6-11.4-12.5 3.5 3.5-12.5L3 30l12.4-6.6-3.5-12.5 12.5 3.5z" fill={color} stroke="var(--line-strong)" strokeWidth="2.5" strokeLinejoin="round" />
    </svg>
  );
}
