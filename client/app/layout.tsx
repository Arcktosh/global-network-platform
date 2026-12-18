import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import '../styles.css';

export const metadata: Metadata = {
  title: 'Member portal',
  manifest: '/manifest.webmanifest',
  icons: { apple: '/app-icon/192' },
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { themeColor: '#101f31', colorScheme: 'light' };
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
