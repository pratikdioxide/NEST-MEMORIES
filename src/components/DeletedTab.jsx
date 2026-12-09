'use client';
import Link from 'next/link';
import Icon from './Icon';
import { useBinCount } from '../core/binCount';
import { plural } from '../core/utils';

export default function DeletedTab() {
  const binCount = useBinCount();

  return (
    <section className="card-a sh-panel">
      <div className="sh-panel-head">
        <h2>Recently deleted</h2>
        <p className="card-sub">
          Photos, events and circles you delete stay in the bin for 30 days before being removed from Nest. Your Telegram files are never deleted.
        </p>
      </div>

      <div className="del-summary">
        <div className="del-summary-left">
          <span className="rd-link-ico" aria-hidden="true"><Icon name="trash" size={20} /></span>
          <div>
            <strong>{binCount > 0 ? `${plural(binCount, 'item')} in Recently deleted` : 'Your bin is empty'}</strong>
            <p className="hint" style={{ margin: '2px 0 0' }}>
              {binCount > 0 ? 'Restore items or clear them permanently from the bin view.' : 'Nothing has been deleted in the last 30 days.'}
            </p>
          </div>
        </div>
        <Link href="/settings/deleted" className="btn btn-primary btn-sm">
          <span>Open Recently deleted</span>
          <Icon name="right" size={16} strokeWidth={2.3} />
        </Link>
      </div>
    </section>
  );
}
