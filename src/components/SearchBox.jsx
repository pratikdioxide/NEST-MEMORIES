'use client';
import Icon from './Icon';

/* Search field used on All photos and Favourites. */
export default function SearchBox({ value, onChange, placeholder = 'Search event, circle, date or person', className = '' }) {
  return (
    <label className={`searchbox ${className}`}>
      <Icon name="search" size={16} strokeWidth={2.3} />
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label="Search photos" autoComplete="off" spellCheck="false" />
      {value && <button type="button" className="searchbox-x" onClick={() => onChange('')} aria-label="Clear search"><Icon name="close" size={13} strokeWidth={2.6} /></button>}
    </label>
  );
}
