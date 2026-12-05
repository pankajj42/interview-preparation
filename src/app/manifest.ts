import type { MetadataRoute } from 'next';

export const dynamic = 'force-static'; // required for the static export

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'PrepPath',
    short_name: 'PrepPath',
    description: 'Think. Practice. Master. One workspace for DSA, dynamic programming, system design and interview problems.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#111B31',
    theme_color: '#111B31',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
