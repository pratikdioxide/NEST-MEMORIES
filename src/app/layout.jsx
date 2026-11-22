import './globals.css';
import { cookies } from 'next/headers';
import Shell from '../components/Shell';
import { COOKIE, readSession } from '../core/auth';
import { THEME_COOKIE, cleanTheme } from '../core/themeCookie';

export const metadata = {
  title: { default: 'Nest', template: '%s · Nest' },
  description: 'A private photo nest: events, a timeline, and a lobby for everything in between.',
  icons: { icon: '/favicon.svg' },
};
export const viewport = { themeColor: '#F6F6F6', width: 'device-width', initialScale: 1 };

export default async function RootLayout({ children }) {
  const userId = await readSession(cookies().get(COOKIE)?.value);
  const theme = cleanTheme(cookies().get(THEME_COOKIE)?.value);
  return (
    <html lang="en" data-theme={theme} suppressHydrationWarning>
      <body><Shell userId={userId}>{children}</Shell></body>
    </html>
  );
}
