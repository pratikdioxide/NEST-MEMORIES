'use client';
import Icon from './Icon';
import { useOnlineStatus } from '../core/usePWA';

/* Subtle monochrome banner displayed whenever the device loses network connectivity. */
export default function OfflineIndicator() {
  const online = useOnlineStatus();
  if (online) return null;
  return (
    <div className="offline-bar" role="status" aria-live="polite">
      <Icon name="wifiOff" size={15} strokeWidth={2.2} />
      <span>You’re offline — showing cached items until you reconnect.</span>
    </div>
  );
}
