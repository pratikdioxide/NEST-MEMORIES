'use client';

/* Authentic geometric vector brand marks for Backblaze B2, Render, Telegram, and Neon.
   Used inline inside section headers and cards on /settings/cloud. */

export function BackblazeIcon({ size = 20, className = '' }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={`cs-brand-ico is-b2 ${className}`.trim()}
      aria-hidden="true"
    >
      <path
        d="M12.6 2.2c.55 2.4-.2 4.35-1.55 5.95-1.1 1.3-2.55 2.4-3.35 4.05-.65 1.35-.75 3.15.1 4.65a5.8 5.8 0 0 0 1.45 1.65c-.55-1.2-.5-2.65.3-3.75.7-1 1.9-1.6 2.35-2.85.2-.55.25-1.15.2-1.75 1.35 1 2.75 2.35 3.1 4.25.25 1.3-.05 2.85-.85 4.05 1.85-.95 3.15-2.85 3.15-5.15 0-3.2-2.2-5.4-3.3-7.6-.55-1.1-.8-2.3-1.6-3.5Z"
        fill="currentColor"
      />
      <path
        d="M12.05 13.75c-.85.85-1.45 1.85-1.35 3.05.1 1.25.95 2.35 2.2 2.75-.35.8-.95 1.45-1.75 1.85 1.85.05 3.55-.8 4.45-2.35.95-1.65.7-3.85-.55-5.2-.8-.85-1.9-1.1-3-.1Z"
        fill="currentColor"
        opacity="0.62"
      />
    </svg>
  );
}

export function RenderIcon({ size = 20, className = '' }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={`cs-brand-ico is-render ${className}`.trim()}
      aria-hidden="true"
    >
      <path
        d="M18.25 2.5C15.1 2.5 12.5 4.98 12.34 8.08c-.14 2.52-2.21 4.42-4.74 4.42H3.5v9h8.84v-4.25a2.1 2.1 0 0 1 2.1-2.1h3.81a6.33 6.33 0 0 0 0-12.65Z"
        fill="currentColor"
      />
    </svg>
  );
}

export function TelegramIcon({ size = 20, className = '' }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={`cs-brand-ico is-tg ${className}`.trim()}
      aria-hidden="true"
    >
      <path
        d="M21.45 4.2 2.85 11.35c-.9.35-.88 1.62.03 1.93l4.68 1.58 1.78 5.38c.26.78 1.24.98 1.78.36l2.6-2.95 4.78 3.5c.72.52 1.74.12 1.92-.75l2.7-14.65c.17-.92-.74-1.66-1.64-1.55Zm-3.18 3.87-8.46 7.52a.6.6 0 0 0-.19.35l-.32 2.66c-.03.24-.37.27-.44.04l-1.15-3.75a.58.58 0 0 1 .25-.66l9.97-6.44c.26-.17.56.17.34.28Z"
        fill="currentColor"
      />
    </svg>
  );
}

export function NeonIcon({ size = 20, className = '' }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={`cs-brand-ico is-neon ${className}`.trim()}
      aria-hidden="true"
    >
      <path
        d="M4.5 3.5h15a1 1 0 0 1 1 1v15a1 1 0 0 1-1.7.71L13.5 14.9V19.5a1 1 0 0 1-1 1h-8a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1Zm2 3v11h4v-7.4l7 7V6.5h-11Z"
        fill="currentColor"
      />
    </svg>
  );
}
