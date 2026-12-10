'use client';
import { notify } from './toast';
import { confirmDialog } from './confirm';

export const VAULT_PENDING_KEY = 'nest_vault_pending_ids';

export function purgeSwThumbCache() {
  try {
    if (typeof navigator !== 'undefined' && navigator.serviceWorker?.controller) {
      navigator.serviceWorker.controller.postMessage({ type: 'PURGE_THUMB_CACHE' });
    }
  } catch {
    // ignore
  }
}

/* Moves selected photo/video IDs into the signed-in user's PIN-locked Private Vault.
   If the user has not set a Vault PIN yet, guides them straight to /vault to create one and auto-hides the items once set. */
export async function moveIdsToVault(ids, { refresh, onDone } = {}) {
  const clean = [...new Set((ids || []).filter(Boolean))];
  if (!clean.length) return { ok: false };

  const one = clean.length === 1;
  const okConfirm = await confirmDialog({
    title: `Move ${one ? 'this item' : `${clean.length} items`} to Private Vault?`,
    text: `${one ? 'It' : 'They'} will be hidden from All photos, Timeline, Events, Search, and other accounts until you unlock your Vault with your PIN.`,
    confirmLabel: 'Move to Vault',
    icon: 'lock',
  });
  if (!okConfirm) return { ok: false, cancelled: true };

  try {
    const res = await fetch('/api/vault', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'add', ids: clean }),
    });
    const data = await res.json().catch(() => ({}));

    if (res.status === 409 && data.needsPin) {
      try { sessionStorage.setItem(VAULT_PENDING_KEY, JSON.stringify(clean)); } catch {}
      notify({
        key: 'vault-pin',
        type: 'info',
        title: 'Set up your Vault PIN first',
        text: 'Create a 4–8 digit PIN to hide your selected items.',
      });
      window.location.assign('/settings?tab=vault');
      return { ok: false, needsPin: true };
    }

    if (!res.ok) {
      notify({ key: 'vault-err', type: 'error', title: data.error || 'Could not move to Private Vault.' });
      return { ok: false };
    }

    purgeSwThumbCache();
    onDone?.();
    await refresh?.();
    notify({
      key: 'vault-ok',
      type: 'success',
      title: data.count === 1 ? 'Moved to Private Vault' : `${data.count} items moved to Private Vault`,
      text: 'Hidden from your main library.',
      action: { label: 'Open Vault', run: () => window.location.assign('/settings?tab=vault') },
    });
    return { ok: true, count: data.count };
  } catch {
    notify({ key: 'vault-err', type: 'error', title: 'Could not reach the server.' });
    return { ok: false };
  }
}
