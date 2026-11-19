// Vercel Blob can be connected in two ways. This file understands both, so uploads work either way:
//  1) classic:  BLOB_READ_WRITE_TOKEN
//  2) store id: BLOB_STORE_ID (or BLOB_READ_WRITE_TOKEN_STORE_ID when the connection prefix is left as default)
//               plus Vercel's automatic sign-in (OIDC) and BLOB_WEBHOOK_PUBLIC_KEY (or the _WEBHOOK_PUBLIC_KEY twin).
export const blobStoreId = () =>
  process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN_STORE_ID || undefined;

export const blobWebhookKey = () =>
  process.env.BLOB_WEBHOOK_PUBLIC_KEY || process.env.BLOB_READ_WRITE_TOKEN_WEBHOOK_PUBLIC_KEY || undefined;

export const blobMode = (): 'token' | 'presigned' | null =>
  process.env.BLOB_READ_WRITE_TOKEN ? 'token' : blobStoreId() ? 'presigned' : null;

/** Extra options for server side put/get/del calls. */
export const blobOptions = (): { storeId?: string } =>
  process.env.BLOB_READ_WRITE_TOKEN ? {} : { storeId: blobStoreId() };

export const NO_BLOB =
  'Vercel Blob is not connected. The site found neither BLOB_READ_WRITE_TOKEN nor a Blob store id. In Vercel open Storage, connect your Blob store to this project (Production), then redeploy.';
