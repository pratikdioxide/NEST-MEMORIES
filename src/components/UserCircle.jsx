'use client';
import { useSession } from '../core/session';
import { useProfiles } from '../core/profiles';
import { ownerOf } from '../core/users';

/* A round avatar for one of the two users: their chosen icon, or the first letter of their name.
   Pratik is green, Ashish is gold. `user` can be a user id or a user object. */
export default function UserCircle({ user, size = 'md', className = '' }) {
  const { get } = useProfiles();
  const u = get(typeof user === 'string' ? user : user?.id);
  if (!u) return null;
  return <span className={`ucircle u-${u.id} ${u.icon ? 'has-icon' : ''} ${size} ${className}`} role="img" aria-label={u.name} title={u.name}>{u.icon || u.initial}</span>;
}

/* "Ashish" tag for items another person made. Shown only when the viewer is the admin,
   so Pratik sees both people's items and Ashish only ever sees his own (no tag needed). */
export function OwnerBadge({ item, className = '', compact = false }) {
  const me = useSession();
  const { get } = useProfiles();
  if (!me || me.role !== 'admin') return null;
  const owner = ownerOf(item);
  if (owner === me.id) return null;
  const u = get(owner);
  if (!u) return null;
  const face = u.icon || u.initial;
  if (compact) return <span className={`ucircle xs u-${u.id} ${u.icon ? 'has-icon' : ''} ${className}`} role="img" aria-label={`Added by ${u.name}`} title={`Added by ${u.name}`}>{face}</span>;
  return (
    <span className={`owner-badge u-${u.id} ${className}`} title={`Added by ${u.name}`}>
      <span className={`ucircle xs u-${u.id} ${u.icon ? 'has-icon' : ''}`} aria-hidden="true">{face}</span>{u.name}
    </span>
  );
}
