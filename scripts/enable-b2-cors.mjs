/* One-time setup: allow browser uploads on a Backblaze B2 bucket.
   B2_ADMIN_KEY_ID=... B2_ADMIN_APPLICATION_KEY=... B2_BUCKET=... node scripts/enable-b2-cors.mjs */
import { setBucketCorsNative } from '../src/server/b2.js';

const { B2_ADMIN_KEY_ID: keyId, B2_ADMIN_APPLICATION_KEY: applicationKey, B2_BUCKET: bucket } = process.env;
if (!keyId || !applicationKey || !bucket) {
  console.error('Set B2_ADMIN_KEY_ID, B2_ADMIN_APPLICATION_KEY and B2_BUCKET.');
  process.exit(1);
}
try {
  await setBucketCorsNative({ keyId, applicationKey, bucket });
  console.log(`CORS enabled on ${bucket}. Wait about 1 minute, then click Test B2.`);
} catch (e) {
  console.error(`Failed: ${e.message}`);
  process.exit(1);
}
