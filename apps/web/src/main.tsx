// First: zod must be configured before any module builds a schema.
import './zod-config.ts';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { createQueryClient } from './api/query-client.ts';
import { createAppRouter } from './app/router.tsx';
import { startLanguage } from './i18n.ts';
import './index.css';

const root = document.getElementById('root');
if (!root) {
  throw new Error('Missing #root element');
}

// One router and one query client for the page's lifetime, made outside React.
const router = createAppRouter();
const queryClient = createQueryClient();

// The chosen language's strings arrive before the first render, so no page starts in English and
// switches. English, bundled, needs no wait.
void startLanguage().then(() => {
  createRoot(root).render(
    <StrictMode>
      <App router={router} queryClient={queryClient} />
    </StrictMode>,
  );
});

if (import.meta.env.PROD && window.isSecureContext && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js').catch((error: unknown) => {
    console.warn('Could not register the Pinwall service worker.', error);
  });
}
