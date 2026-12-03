/**
 * Starts PDF.js's worker from a page whose origin is opaque.
 *
 * Content runs in a sandbox without `allow-same-origin`, so the viewer page's origin is `null`.
 * A worker's script must be same-origin with the page that starts it, which no URL of the grant
 * is from there: `new Worker(url)` fails, and so does the wrapper PDF.js makes itself, a module
 * worker from a `blob:` URL, because Chromium refuses module workers from a `blob:` URL made in
 * an opaque origin (Firefox accepts them). A classic worker from a `blob:` URL runs in both: the
 * blob is the page's own, so it shares the page's origin. Its one line imports PDF.js's worker
 * module with `import()`, a CORS request with `Origin: null`, which every content response
 * allows. Once imported, the module answers on the worker's own port, as it would in a worker
 * started from its URL.
 */

/** What the wrapper posts when the import fails, so the page can do without the worker. */
export const IMPORT_FAILED = 'pinwall:pdf-worker-failed';

/** The script of the classic worker that imports PDF.js's worker module from `url`. */
export function wrapperScript(url: string): string {
  return `import(${JSON.stringify(url)}).catch(() => postMessage(${JSON.stringify(IMPORT_FAILED)}));`;
}

/** What `startWorker` builds the worker with; the browser's own unless a test gives others. */
export interface WorkerEnv {
  Worker: typeof Worker;
  Blob: typeof Blob;
  createObjectURL(blob: Blob): string;
  revokeObjectURL(url: string): void;
}

const browser = (): WorkerEnv => ({
  Worker,
  Blob,
  createObjectURL: (blob) => URL.createObjectURL(blob),
  revokeObjectURL: (url) => URL.revokeObjectURL(url),
});

/**
 * A worker running PDF.js's worker module from `url` (absolute: a relative one would resolve
 * against the `blob:` URL), once its first message has come: PDF.js's `ready`, which its message
 * handler ignores, so the worker can be handed to PDF.js after it. Null when no worker can run
 * the module here (the worker cannot be made, fails to load, or the import fails); PDF.js then
 * works on the page's own thread.
 */
export function startWorker(url: string, env: WorkerEnv = browser()): Promise<Worker | null> {
  let blobUrl: string;
  let worker: Worker;
  try {
    blobUrl = env.createObjectURL(new env.Blob([wrapperScript(url)], { type: 'text/javascript' }));
    worker = new env.Worker(blobUrl);
  } catch {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const settle = (ready: boolean) => {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
      env.revokeObjectURL(blobUrl);
      if (!ready) worker.terminate();
      resolve(ready ? worker : null);
    };
    const onMessage = (event: MessageEvent) => settle(event.data !== IMPORT_FAILED);
    const onError = () => settle(false);
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
  });
}
