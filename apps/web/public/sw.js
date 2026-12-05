// Only app pages get an offline response. Raw artifacts, original share links,
// and server endpoints keep their normal network behavior.
const appPages = [
  /^\/$/,
  /^\/(?:signin|setup|connect|search|oauth\/consent)\/?$/i,
  /^\/projects\/[^/]+(?:\/folders\/[^/]+)?\/?$/i,
  /^\/a\/[^/]+(?:\/v\/[^/]+|\/compare)?\/?$/i,
  /^\/s\/[^/]+\/?$/i,
  /^\/(?:settings|admin)(?:\/[^/]+)?\/?$/i,
];

// The fallback travels with the worker. Opening it needs no other files or cached data.
const offlinePage = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light dark">
    <title>Can’t connect to Pinwall</title>
    <style>
      body {
        display: grid;
        min-height: 100vh;
        min-height: 100dvh;
        margin: 0;
        place-items: center;
        font: 1rem/1.5 system-ui, sans-serif;
      }
      main { max-width: 30rem; padding: 2rem; }
      h1 { font-size: 1.5rem; line-height: 1.25; }
      a { display: inline-block; padding-block: 0.75rem; }
    </style>
  </head>
  <body>
    <main>
      <h1>Can’t connect to Pinwall</h1>
      <p>Check your connection and try again.</p>
      <a href="">Try again</a>
    </main>
  </body>
</html>`;

globalThis.addEventListener('activate', (event) => {
  event.waitUntil(globalThis.clients.claim());
});

globalThis.addEventListener('fetch', (event) => {
  const { request } = event;
  if (
    request.method !== 'GET' ||
    request.mode !== 'navigate' ||
    request.destination !== 'document'
  ) {
    return;
  }

  const url = new URL(request.url);
  if (
    url.origin !== globalThis.location.origin ||
    !appPages.some((route) => route.test(url.pathname))
  ) {
    return;
  }

  event.respondWith(
    fetch(request).catch(
      () =>
        new Response(offlinePage, {
          status: 503,
          headers: {
            'Cache-Control': 'no-store',
            'Content-Security-Policy':
              "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
            'Content-Type': 'text/html; charset=utf-8',
          },
        }),
    ),
  );
});
