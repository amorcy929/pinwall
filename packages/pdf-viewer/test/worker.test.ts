import { expect, test, vi } from 'vitest';
import { IMPORT_FAILED, startWorker, type WorkerEnv, wrapperScript } from '../src/worker.ts';

const URL_OF_WORKER = 'http://localhost:8080/c/tok/__pinwall/pdf/pdf.worker.mjs';

/** A stand-in for `Worker` that records how it was made and plays the worker's first answer. */
class FakeWorker extends EventTarget {
  static made: FakeWorker[] = [];
  terminated = false;
  constructor(
    readonly url: string,
    readonly options?: WorkerOptions,
  ) {
    super();
    FakeWorker.made.push(this);
  }
  terminate(): void {
    this.terminated = true;
  }
}

/** An environment whose workers are `FakeWorker`s, and whose blobs are recorded. */
function fakeEnv(o: { throws?: boolean } = {}) {
  FakeWorker.made = [];
  const blobs: Blob[] = [];
  const revoked: string[] = [];
  const env: WorkerEnv = {
    Worker: (o.throws
      ? class {
          constructor() {
            throw new DOMException('refused', 'SecurityError');
          }
        }
      : FakeWorker) as unknown as typeof Worker,
    Blob,
    createObjectURL: (blob) => {
      blobs.push(blob);
      return `blob:null/${blobs.length}`;
    },
    revokeObjectURL: (url) => revoked.push(url),
  };
  return { env, blobs, revoked };
}

function lastWorker(): FakeWorker {
  const worker = FakeWorker.made.at(-1);
  if (worker === undefined) throw new Error('no worker was made');
  return worker;
}

test('the wrapper is one line that imports the module and says so when the import fails', () => {
  expect(wrapperScript(URL_OF_WORKER)).toBe(
    `import("${URL_OF_WORKER}").catch(() => postMessage("${IMPORT_FAILED}"));`,
  );
  // The URL is a string literal, whatever it holds.
  expect(wrapperScript('http://x/"a\\b')).toContain('import("http://x/\\"a\\\\b")');
});

test('a classic worker from a blob of the wrapper is handed over after its first message', async () => {
  const { env, blobs, revoked } = fakeEnv();
  const started = startWorker(URL_OF_WORKER, env);
  const worker = lastWorker();
  // Classic: a module worker from a blob: URL is refused in an opaque origin (Chromium).
  expect(worker.url).toBe('blob:null/1');
  expect(worker.options).toBeUndefined();
  expect(blobs[0]?.type).toBe('text/javascript');
  expect(await blobs[0]?.text()).toBe(wrapperScript(URL_OF_WORKER));

  worker.dispatchEvent(new MessageEvent('message', { data: { action: 'ready' } }));
  expect(await started).toBe(worker);
  expect(worker.terminated).toBe(false);
  expect(revoked).toEqual(['blob:null/1']);
  // It listens no more: PDF.js's handler takes the port from here.
  const late = vi.fn();
  worker.addEventListener('message', late);
  worker.dispatchEvent(new MessageEvent('message', { data: IMPORT_FAILED }));
  expect(worker.terminated).toBe(false);
});

test('no worker when the import fails, the worker fails to load, or none can be made', async () => {
  const failing = fakeEnv();
  const imported = startWorker(URL_OF_WORKER, failing.env);
  lastWorker().dispatchEvent(new MessageEvent('message', { data: IMPORT_FAILED }));
  expect(await imported).toBeNull();
  expect(lastWorker().terminated).toBe(true);
  expect(failing.revoked).toEqual(['blob:null/1']);

  const erroring = fakeEnv();
  const loaded = startWorker(URL_OF_WORKER, erroring.env);
  lastWorker().dispatchEvent(new Event('error'));
  expect(await loaded).toBeNull();
  expect(lastWorker().terminated).toBe(true);

  expect(await startWorker(URL_OF_WORKER, fakeEnv({ throws: true }).env)).toBeNull();
});
