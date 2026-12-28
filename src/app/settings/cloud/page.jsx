'use client';
import Link from 'next/link';
import Icon from '../../../components/Icon';
import CloudStorageCard from '../../../components/CloudStorageCard';
import { useSession } from '../../../core/session';
import { isAdmin } from '../../../core/users';

export default function CloudSettingsPage() {
  const me = useSession();
  const admin = isAdmin(me);

  return (
    <div className="manage rd-page cs-page">
      <div className="album-top">
        <Link href="/settings" className="back">
          <Icon name="left" size={16} strokeWidth={2.4} />
          Settings
        </Link>
      </div>
      <header className="ap-head">
        <div>
          <p className="eyebrow">Infrastructure</p>
          <h1>Cloud &amp; Servers</h1>
          <p>Manage Render failover servers, bandwidth usage, Telegram storage, Backblaze B2 buckets, and Neon databases.</p>
        </div>
      </header>

      {admin ? (
        <CloudStorageCard standalone />
      ) : (
        <section className="card-a cs-denied">
          <Icon name="lock" size={22} />
          <h2>Admin access required</h2>
          <p className="card-sub">Only the admin account can view or configure cloud storage and Render worker servers.</p>
          <Link href="/settings" className="btn btn-ghost btn-sm">Back to Settings</Link>
        </section>
      )}
    </div>
  );
}
