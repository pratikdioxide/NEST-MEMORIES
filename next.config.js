/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  experimental: {
    instrumentationHook: true, // starts the Telegram connection + self-ping when the server boots
    serverComponentsExternalPackages: ['telegram', 'pg', 'big-integer', 'exiftool-vendored'],
  },
};
module.exports = nextConfig;
