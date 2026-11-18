// Every limit in one place. Each can be changed with an environment variable.
const num = (key: string, fallback: number) => {
  const v = Number(process.env[key]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
};

/** Telegram bots can only DOWNLOAD files up to 20 MB, so nothing bigger can be shown back on the site. */
export const TELEGRAM_DOWNLOAD_CAP_MB = 20;

export const LIMITS = {
  maxPhotoMB: Math.min(num('MAX_PHOTO_MB', 20), TELEGRAM_DOWNLOAD_CAP_MB),
  maxVideoMB: Math.min(num('MAX_VIDEO_MB', 20), TELEGRAM_DOWNLOAD_CAP_MB),
  maxFilesPerBatch: num('MAX_FILES_PER_BATCH', 50),
  uploadConcurrency: Math.min(num('UPLOAD_CONCURRENCY', 2), 4),
  uploadsPerHour: num('UPLOADS_PER_HOUR', 300),
  loginAttempts: num('LOGIN_ATTEMPTS', 5),
  loginWindowMin: num('LOGIN_WINDOW_MIN', 15),
  tributesPerHour: num('TRIBUTES_PER_HOUR', 5),
  tributeMaxChars: num('TRIBUTE_MAX_CHARS', 500),
  captionMaxChars: 1000, // Telegram caption limit
  pageSize: Math.min(num('PAGE_SIZE', 60), 100),
  sessionDays: num('SESSION_DAYS', 30),
  telegramMaxRetries: num('TELEGRAM_MAX_RETRIES', 4),
  telegramMaxWaitSec: num('TELEGRAM_MAX_WAIT_SEC', 15),
  bulkMaxIds: 200, // items changed or deleted in one request
};

export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'];
export const VIDEO_TYPES = ['video/mp4', 'video/quicktime', 'video/webm'];
export const ALLOWED_TYPES = [...IMAGE_TYPES, ...VIDEO_TYPES];

export const maxBytesFor = (mime: string) =>
  (VIDEO_TYPES.includes(mime) ? LIMITS.maxVideoMB : LIMITS.maxPhotoMB) * 1024 * 1024;

/** The limits the browser needs to know about. */
export const clientLimits = () => ({
  maxPhotoMB: LIMITS.maxPhotoMB,
  maxVideoMB: LIMITS.maxVideoMB,
  maxFilesPerBatch: LIMITS.maxFilesPerBatch,
  uploadConcurrency: LIMITS.uploadConcurrency,
  accept: ALLOWED_TYPES.join(','),
  imageTypes: IMAGE_TYPES,
  videoTypes: VIDEO_TYPES,
});
