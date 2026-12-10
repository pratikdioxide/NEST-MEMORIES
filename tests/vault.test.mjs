import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDeviceFingerprint,
  isUnrecognizedDevice,
  validateVaultPin,
  canAccessVaultPhoto,
} from '../src/core/sessionRules.mjs';

test('buildDeviceFingerprint normalizes OS and browser patch versions', () => {
  const a = buildDeviceFingerprint({ deviceType: 'desktop', os: 'macOS 14.5', browser: 'Chrome 128', deviceModel: 'Mac' });
  const b = buildDeviceFingerprint({ deviceType: 'desktop', os: 'macOS 15.1', browser: 'Chrome 131', deviceModel: 'Mac' });
  const c = buildDeviceFingerprint({ deviceType: 'mobile', os: 'iOS 17.6', browser: 'Safari 17', deviceModel: 'iPhone' });
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test('isUnrecognizedDevice returns false on first login and true only for brand-new devices', () => {
  const macChrome = buildDeviceFingerprint({ deviceType: 'desktop', os: 'macOS 14', browser: 'Chrome 128', deviceModel: 'Mac' });
  const iphoneSafari = buildDeviceFingerprint({ deviceType: 'mobile', os: 'iOS 17', browser: 'Safari 17', deviceModel: 'iPhone' });

  // First-ever login has no prior fingerprints -> no spurious alert
  assert.equal(isUnrecognizedDevice(macChrome, []), false);
  // Same device family returning -> recognized
  assert.equal(isUnrecognizedDevice(macChrome, [macChrome]), false);
  // Brand-new device family -> unrecognized alert!
  assert.equal(isUnrecognizedDevice(iphoneSafari, [macChrome]), true);
});

test('validateVaultPin accepts 4-8 numeric digits and rejects invalid inputs', () => {
  assert.equal(validateVaultPin('1234').ok, true);
  assert.equal(validateVaultPin('00991234').ok, true);
  assert.equal(validateVaultPin('123').ok, false);
  assert.equal(validateVaultPin('123456789').ok, false);
  assert.equal(validateVaultPin('12ab').ok, false);
  assert.equal(validateVaultPin('').ok, false);
  assert.equal(validateVaultPin(null).ok, false);
});

test('canAccessVaultPhoto strictly isolates Private Vault per owner and unlock state', () => {
  const normalPhoto = { id: 'p1', owner: 'ashish', vault_owner: null };
  const ashishVaulted = { id: 'p2', owner: 'ashish', vault_owner: 'ashish' };
  const pratikVaulted = { id: 'p3', owner: 'pratik', vault_owner: 'pratik' };

  // Non-vaulted photos pass through to normal library access checks
  assert.equal(canAccessVaultPhoto(normalPhoto, 'pratik', false), true);

  // Vaulted photo: locked owner is DENIED
  assert.equal(canAccessVaultPhoto(ashishVaulted, 'ashish', false), false);
  // Vaulted photo: unlocked owner is ALLOWED
  assert.equal(canAccessVaultPhoto(ashishVaulted, 'ashish', true), true);
  // Vaulted photo: even admin (Pratik) with an unlocked vault is DENIED Ashish's vault photo
  assert.equal(canAccessVaultPhoto(ashishVaulted, 'pratik', true), false);
  // Vaulted photo: Ashish with an unlocked vault is DENIED Pratik's vault photo
  assert.equal(canAccessVaultPhoto(pratikVaulted, 'ashish', true), false);
});
