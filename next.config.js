/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    // the face models never change: the browser keeps them after the first download
    return [{ source: '/models/:file*', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] }];
  },
  experimental: {
    instrumentationHook: true, // starts the Telegram connection + self-ping when the server boots
    serverComponentsExternalPackages: [
      'telegram',
      'pg',
      'big-integer',
      '@electric-sql/pglite',
      'ffmpeg-static',
      '@vladmandic/face-api',
      '@tensorflow/tfjs',
      '@tensorflow/tfjs-backend-wasm',
    ],
  },
};
module.exports = nextConfig;
