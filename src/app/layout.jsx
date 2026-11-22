import './globals.css';
import Shell from '../components/Shell';

export const metadata = {
  title: { default: 'Nest', template: '%s · Nest' },
  description: 'Pratik’s photo nest: events, a timeline, and a lobby for everything in between.',
  icons: { icon: '/favicon.svg' },
};
export const viewport = { themeColor: '#FBF6EF', width: 'device-width', initialScale: 1 };

const themeScript = `try{var t=localStorage.getItem('nest:theme');document.documentElement.dataset.theme=t==='dark'?'dark':'light'}catch(e){document.documentElement.dataset.theme='light'}`;

export default function RootLayout({ children }) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body><Shell>{children}</Shell></body>
    </html>
  );
}
