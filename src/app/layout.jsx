import './globals.css';
import { cookies } from 'next/headers';
import Shell from '../components/Shell';
import { COOKIE, readSession } from '../core/auth';

export const metadata = {
  title: { default: 'Nest', template: '%s · Nest' },
  description: 'A private photo nest: events, a timeline, and a lobby for everything in between.',
  icons: { icon: '/favicon.svg' },
};
export const viewport = { themeColor: '#F6F6F6', width: 'device-width', initialScale: 1 };

const themeScript = `try{var t=localStorage.getItem('nest:theme');document.documentElement.dataset.theme=t==='dark'?'dark':'light'}catch(e){document.documentElement.dataset.theme='light'}`;

export default async function RootLayout({ children }) {
  const userId = await readSession(cookies().get(COOKIE)?.value);
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body><Shell userId={userId}>{children}</Shell></body>
    </html>
  );
}
