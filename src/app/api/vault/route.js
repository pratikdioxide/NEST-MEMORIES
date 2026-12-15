import { NextResponse } from 'next/server';
import { COOKIE, isSameOrigin, sessionCookieOptions } from '../../../core/auth';
import { unauthorizedResponse, verifyServerSession } from '../../../server/sessions';
import {
  VAULT_COOKIE,
  VAULT_UNLOCK_TTL_SEC,
  addUploadedVaultPhotos,
  changeVaultPin,
  createVaultFolder,
  createVaultToken,
  deleteVaultFolder,
  deleteVaultPhotos,
  getVaultStatus,
  listVaultFolders,
  listVaultPhotos,
  movePhotosToVault,
  moveVaultFolder,
  moveVaultPhotos,
  removePhotosFromVault,
  renameVaultFolder,
  setupVaultPin,
  verifyVaultPinForUser,
  verifyVaultToken,
} from '../../../server/vault';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

/* GET /api/vault -> returns Private Vault status (hasPin, unlocked, count) and, ONLY when unlocked, the owner's vaulted photos & folders. */
export async function GET(req) {
  const auth = await verifyServerSession(req.cookies.get(COOKIE)?.value);
  if (!auth) return unauthorizedResponse(req);

  const vaultToken = verifyVaultToken(req.cookies.get(VAULT_COOKIE)?.value, auth.userId, auth.sid);
  const unlocked = Boolean(vaultToken);
  try {
    const status = await getVaultStatus(auth.userId, unlocked, vaultToken?.exp || null);
    const [photos, folders] = status.unlocked
      ? await Promise.all([listVaultPhotos(auth.userId), listVaultFolders(auth.userId)])
      : [[], []];
    return NextResponse.json({ ...status, photos, folders }, { headers: NO_STORE });
  } catch (e) {
    console.error('vault GET failed:', e.message);
    return NextResponse.json({ error: 'Could not load Private Vault.' }, { status: 502, headers: NO_STORE });
  }
}

/* POST /api/vault -> setup | unlock | lock | change-pin | add | remove | delete | upload | create-folder | rename-folder | move-folder | delete-folder | move-photos */
export async function POST(req) {
  if (!isSameOrigin(req)) return NextResponse.json({ error: 'Forbidden.' }, { status: 403, headers: NO_STORE });
  const auth = await verifyServerSession(req.cookies.get(COOKIE)?.value);
  if (!auth) return unauthorizedResponse(req);

  let body;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'Bad request.' }, { status: 400, headers: NO_STORE }); }

  const vaultToken = verifyVaultToken(req.cookies.get(VAULT_COOKIE)?.value, auth.userId, auth.sid);
  const unlocked = Boolean(vaultToken);
  const action = String(body?.action || '');

  try {
    if (action === 'setup') {
      const out = await setupVaultPin(auth.userId, body?.pin);
      if (out.error) return NextResponse.json({ error: out.error }, { status: out.status || 400, headers: NO_STORE });
      const token = createVaultToken(auth.userId, auth.sid);
      const status = await getVaultStatus(auth.userId, true, Date.now() + VAULT_UNLOCK_TTL_SEC * 1000);
      const res = NextResponse.json({ ok: true, ...status, photos: [], folders: [] }, { headers: NO_STORE });
      if (token) res.cookies.set(VAULT_COOKIE, token, sessionCookieOptions(req, VAULT_UNLOCK_TTL_SEC));
      return res;
    }

    if (action === 'unlock') {
      const out = await verifyVaultPinForUser(auth.userId, body?.pin);
      if (!out.ok) return NextResponse.json({ error: out.error }, { status: out.status || 401, headers: NO_STORE });
      const token = createVaultToken(auth.userId, auth.sid);
      const exp = Date.now() + VAULT_UNLOCK_TTL_SEC * 1000;
      const [status, photos, folders] = await Promise.all([
        getVaultStatus(auth.userId, true, exp),
        listVaultPhotos(auth.userId),
        listVaultFolders(auth.userId),
      ]);
      const res = NextResponse.json({ ok: true, ...status, photos, folders }, { headers: NO_STORE });
      if (token) res.cookies.set(VAULT_COOKIE, token, sessionCookieOptions(req, VAULT_UNLOCK_TTL_SEC));
      return res;
    }

    if (action === 'lock') {
      const status = await getVaultStatus(auth.userId, false, null);
      const res = NextResponse.json({ ok: true, ...status, photos: [], folders: [] }, { headers: NO_STORE });
      res.cookies.set(VAULT_COOKIE, '', sessionCookieOptions(req, 0));
      return res;
    }

    if (action === 'change-pin') {
      if (!unlocked) return NextResponse.json({ error: 'Unlock your Vault first.' }, { status: 403, headers: NO_STORE });
      const out = await changeVaultPin(auth.userId, body?.currentPin, body?.nextPin);
      if (!out.ok) return NextResponse.json({ error: out.error }, { status: out.status || 400, headers: NO_STORE });
      const token = createVaultToken(auth.userId, auth.sid);
      const res = NextResponse.json({ ok: true }, { headers: NO_STORE });
      if (token) res.cookies.set(VAULT_COOKIE, token, sessionCookieOptions(req, VAULT_UNLOCK_TTL_SEC));
      return res;
    }

    if (action === 'add') {
      const status = await getVaultStatus(auth.userId, unlocked, vaultToken?.exp || null);
      if (!status.hasPin) {
        return NextResponse.json({ error: 'Set up your Private Vault PIN first.', needsPin: true }, { status: 409, headers: NO_STORE });
      }
      const out = await movePhotosToVault(auth.userId, body?.ids, body?.folderId || null);
      if (out.error) return NextResponse.json({ error: out.error }, { status: out.status || 400, headers: NO_STORE });
      return NextResponse.json(out, { headers: NO_STORE });
    }

    if (action === 'remove') {
      if (!unlocked) return NextResponse.json({ error: 'Unlock your Vault first.' }, { status: 403, headers: NO_STORE });
      const out = await removePhotosFromVault(auth.userId, body?.ids);
      if (out.error) return NextResponse.json({ error: out.error }, { status: out.status || 400, headers: NO_STORE });
      return NextResponse.json(out, { headers: NO_STORE });
    }

    if (action === 'delete') {
      if (!unlocked) return NextResponse.json({ error: 'Unlock your Vault first.' }, { status: 403, headers: NO_STORE });
      const out = await deleteVaultPhotos(auth.userId, body?.ids);
      if (out.error) return NextResponse.json({ error: out.error }, { status: out.status || 400, headers: NO_STORE });
      return NextResponse.json(out, { headers: NO_STORE });
    }

    if (action === 'upload') {
      if (!unlocked) return NextResponse.json({ error: 'Unlock your Vault first.' }, { status: 403, headers: NO_STORE });
      const out = await addUploadedVaultPhotos(auth.userId, { items: body?.items, folderId: body?.folderId || null });
      if (out.error) return NextResponse.json({ error: out.error }, { status: out.status || 400, headers: NO_STORE });
      return NextResponse.json(out, { headers: NO_STORE });
    }

    if (action === 'create-folder') {
      if (!unlocked) return NextResponse.json({ error: 'Unlock your Vault first.' }, { status: 403, headers: NO_STORE });
      const out = await createVaultFolder(auth.userId, { name: body?.name, parentId: body?.parentId || null });
      if (out.error) return NextResponse.json({ error: out.error }, { status: out.status || 400, headers: NO_STORE });
      return NextResponse.json(out, { headers: NO_STORE });
    }

    if (action === 'rename-folder') {
      if (!unlocked) return NextResponse.json({ error: 'Unlock your Vault first.' }, { status: 403, headers: NO_STORE });
      const out = await renameVaultFolder(auth.userId, { id: body?.id, name: body?.name });
      if (out.error) return NextResponse.json({ error: out.error }, { status: out.status || 400, headers: NO_STORE });
      return NextResponse.json(out, { headers: NO_STORE });
    }

    if (action === 'move-folder') {
      if (!unlocked) return NextResponse.json({ error: 'Unlock your Vault first.' }, { status: 403, headers: NO_STORE });
      const out = await moveVaultFolder(auth.userId, { id: body?.id, parentId: body?.parentId || null });
      if (out.error) return NextResponse.json({ error: out.error }, { status: out.status || 400, headers: NO_STORE });
      return NextResponse.json(out, { headers: NO_STORE });
    }

    if (action === 'delete-folder') {
      if (!unlocked) return NextResponse.json({ error: 'Unlock your Vault first.' }, { status: 403, headers: NO_STORE });
      const out = await deleteVaultFolder(auth.userId, { id: body?.id });
      if (out.error) return NextResponse.json({ error: out.error }, { status: out.status || 400, headers: NO_STORE });
      return NextResponse.json(out, { headers: NO_STORE });
    }

    if (action === 'move-photos') {
      if (!unlocked) return NextResponse.json({ error: 'Unlock your Vault first.' }, { status: 403, headers: NO_STORE });
      const out = await moveVaultPhotos(auth.userId, { ids: body?.ids, folderId: body?.folderId || null });
      if (out.error) return NextResponse.json({ error: out.error }, { status: out.status || 400, headers: NO_STORE });
      return NextResponse.json(out, { headers: NO_STORE });
    }

    return NextResponse.json({ error: 'Unknown action.' }, { status: 400, headers: NO_STORE });
  } catch (e) {
    console.error('vault POST failed:', e.message);
    return NextResponse.json({ error: 'Could not update Private Vault.' }, { status: 502, headers: NO_STORE });
  }
}
