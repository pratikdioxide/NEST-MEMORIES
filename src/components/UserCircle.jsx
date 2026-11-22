'use client';
import { useSession } from '../core/session';
import { USERS, ownerOf } from '../core/users';

/* A round initial for one of the two users. Pratik is green, Ashish is gold. */
export default function UserCircle({ user, size = 'md', className = '' }) {
  const u = typeof user === 'string' ? USERS[user] : user;
  if (!u) return null;
  return <span className={`ucircle u-${u.id} ${size} ${className}`} role="img" aria-label={u.name} title={u.name}>{u.initial}</span>;
}

/* "Ashish" tag for items another person made. Shown only when the viewer is the admin,
   so Pratik sees both people's items and Ashish only ever sees his own (no tag needed). */
export function OwnerBadge({ item, className = '', compact = false }) {
  const me = useSession();
  if (!me || me.role !== 'admin') return null;
  const owner = ownerOf(item);
  if (owner === me.id) return null;
  const u = USERS[owner];
  if (compact) return <span className={`ucircle xs u-${u.id} ${className}`} role="img" aria-label={`Added by ${u.name}`} title={`Added by ${u.name}`}>{u.initial}</span>;
  return (
    <span className={`owner-badge u-${u.id} ${className}`} title={`Added by ${u.name}`}>
      <span className={`ucircle xs u-${u.id}`} aria-hidden="true">{u.initial}</span>{u.name}
    </span>
  );
}
