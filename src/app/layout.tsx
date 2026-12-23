import type { Metadata, Viewport } from 'next';
import { GeistMono } from 'geist/font/mono';
import './globals.css';
import { Providers } from '@/components/providers';

export const metadata: Metadata = {
  title: {
    default: 'ClipForge: vídeos longos viram clipes',
    template: '%s · ClipForge',
  },
  description:
    'O ClipForge analisa vídeos longos, acha os momentos que valem um clipe, enquadra na vertical e põe as legendas.',
  applicationName: 'ClipForge',
  icons: {
    icon: [{ url: '/icon.svg', type: 'image/svg+xml' }],
  },
};

export const viewport: Viewport = {
  themeColor: '#0b0b0c',
  colorScheme: 'dark',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" className={GeistMono.variable}>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
