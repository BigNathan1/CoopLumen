import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { Inter } from 'next/font/google';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { ToastProvider } from '@/hooks/useToast';
import { AuthProvider } from '@/hooks/useAuth';
import { ThemeProvider } from '@/hooks/useTheme';
import { SWRProvider } from '@/lib/swr';
import { LocaleProvider } from '@/hooks/useLocale';
import { ToastDisplay } from '@/components/layout/ToastDisplay';
import { Footer } from '@/components/layout/Footer';
import { PageTransition } from '@/components/layout/PageTransition';
import { ServiceWorkerRegistration } from '@/components/layout/ServiceWorkerRegistration';
import { THEME_INIT_SCRIPT } from '@/lib/theme';
import { LOCALE_INIT_SCRIPT, getDefaultLocale, getDirection } from '@/lib/i18n';
import { validateFrontendEnv } from '@/lib/env';
import './globals.css';

validateFrontendEnv();

const inter = Inter({ subsets: ['latin'] });

const defaultLocale = getDefaultLocale();
const defaultDirection = getDirection(defaultLocale);

export const metadata: Metadata = {
  title: 'CoopLumen — Decentralized Community Finance',
  description: 'Open-source community finance network powered by the Stellar blockchain.',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Set by src/proxy.ts. The CSP only allows inline scripts carrying it.
  const nonce = (await headers()).get('x-nonce') ?? undefined;

  return (
    // The pre-paint scripts below set the theme class and the `lang`/`dir`
    // attributes on this element, so the server markup and the hydrated markup
    // differ here by design.
    <html lang={defaultLocale} dir={defaultDirection} suppressHydrationWarning>
      <head>
        {/* Both run before first paint to avoid a flash of the wrong palette or direction. */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: LOCALE_INIT_SCRIPT }} />
      </head>
      <body className={inter.className}>
        <SWRProvider>
          <ThemeProvider>
            <LocaleProvider defaultLocale={defaultLocale}>
              <ToastProvider>
                <AuthProvider>
                  <ErrorBoundary>
                    <PageTransition>{children}</PageTransition>
                  </ErrorBoundary>
                  <Footer />
                  <ToastDisplay />
                  <ServiceWorkerRegistration />
                </AuthProvider>
              </ToastProvider>
            </LocaleProvider>
          </ThemeProvider>
        </SWRProvider>
      </body>
    </html>
  );
}
