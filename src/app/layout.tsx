import type { Metadata, Viewport } from 'next';
import InitColorSchemeScript from '@mui/material/InitColorSchemeScript';
import '@fontsource-variable/space-grotesk/index.css';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import './globals.css';
import Providers from '@/components/Providers';
import Shell from '@/components/Shell';
import { AuthProvider } from '@/components/Auth';
import { buildNav } from '@/lib/catalog';

export const metadata: Metadata = {
  applicationName: 'PrepPath',
  title: { default: 'PrepPath · Think. Practice. Master.', template: '%s · PrepPath' },
  description: 'One workspace for DSA, dynamic programming, system design and interview problems, with progress that follows you across devices.',
  openGraph: { title: 'PrepPath', description: 'Think. Practice. Master.', siteName: 'PrepPath', type: 'website' },
  twitter: { card: 'summary_large_image', title: 'PrepPath', description: 'Think. Practice. Master.' },
  appleWebApp: { capable: true, title: 'PrepPath', statusBarStyle: 'black-translucent' },
};
export const viewport: Viewport = { themeColor: [{ media: '(prefers-color-scheme: light)', color: '#f2f4f8' }, { media: '(prefers-color-scheme: dark)', color: '#111B31' }] };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const nav = buildNav();
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <InitColorSchemeScript attribute="data-mui-color-scheme" defaultMode="system" />
        <Providers>
          <AuthProvider>
            <Shell nav={nav}>{children}</Shell>
          </AuthProvider>
        </Providers>
      </body>
    </html>
  );
}
