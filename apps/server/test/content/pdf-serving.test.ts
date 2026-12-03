import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { READ_ONLY_ATTRIBUTE } from '@pinwall/shared/protocol';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { annotatorTag } from '../../src/content/annotator-inject.ts';
import {
  contentBaseUrl,
  contentUrl,
  createGrant,
  type GrantMode,
} from '../../src/content/grants.ts';
import { PDF_VIEWER_PATH, renderPdfViewerPage } from '../../src/content/pdf-page.ts';
import { CONTENT_SANDBOX_CSP } from '../../src/content/serve.ts';
import type { UserRow } from '../../src/db/schema.ts';
import { t } from '../../src/lib/i18n.ts';
import { createSignedInUser } from '../helpers/auth.ts';
import { CONTENT_ENV, fetchContent } from '../helpers/content.ts';
import { createTestContext, type TestContext } from '../helpers/context.ts';
import { publishFiles } from '../helpers/publish.ts';

const sha256 = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');

/** Bytes a server never reads as a PDF: only the name says what the file is. */
const PDF = Buffer.from(`%PDF-1.4\n${'0123456789abcdef'.repeat(64)}\n%%EOF\n`, 'latin1');

/** The folder the global setup built the PDF viewer into. */
const VIEWER_DIST = join(
  dirname(createRequire(import.meta.url).resolve('@pinwall/pdf-viewer/build')),
  'dist',
);

/** Every load a browser names (`Sec-Fetch-Dest`) that is not a frame, and none at all. */
const NOT_A_FRAME = ['document', 'empty', 'embed', 'object', 'script', undefined] as const;

const dest = (destination: string | undefined): Record<string, string> =>
  destination === undefined ? {} : { 'sec-fetch-dest': destination };

test('the viewer page escapes what it names and marks its root read-only', () => {
  const page = renderPdfViewerPage({
    title: 'a"<b>&.pdf',
    fileUrl: 'https://x.test/c/tok/a%22%3Cb%3E%26.pdf',
    baseUrl: 'https://x.test/c/tok/',
  });
  expect(page).toMatch(new RegExp(`^<!doctype html><html ${READ_ONLY_ATTRIBUTE}><head>`));
  expect(page).toContain('<title>a&quot;&lt;b&gt;&amp;.pdf</title>');
  expect(page).toContain('data-file="https://x.test/c/tok/a%22%3Cb%3E%26.pdf"');
  expect(page).toContain(
    `<link rel="stylesheet" href="https://x.test/c/tok/${PDF_VIEWER_PATH}viewer.css">`,
  );
  expect(page).toContain(
    `<script type="module" src="https://x.test/c/tok/${PDF_VIEWER_PATH}viewer.mjs"></script>`,
  );
  // The strings the script fills in or shows, from the catalog.
  const attribute = (key: string) => t(key).replaceAll("'", '&#39;');
  expect(page).toContain(`data-page-count="${attribute('content.pdf.pageCount')}"`);
  expect(page).toContain(`data-page-label="${attribute('content.pdf.pageCountLabel')}"`);
  expect(page).toContain(`data-password="${attribute('content.pdf.password')}"`);
  expect(page).toContain(`data-failed="${attribute('content.pdf.failed')}"`);
  for (const key of ['content.pdf.zoomOut', 'content.pdf.zoomIn', 'content.pdf.fitWidth']) {
    expect(page).toContain(`aria-label="${t(key)}"`);
  }
  // The controls wait for the script.
  expect(page.match(/<button [^>]*disabled>/g)).toHaveLength(3);
});

describe.each([
  ['single-domain', {}],
  ['content-domain', CONTENT_ENV],
] as const)('PDFs in %s mode', (mode, env) => {
  const single = mode === 'single-domain';
  let ctx: TestContext;
  let owner: UserRow;

  beforeEach(async () => {
    ctx = await createTestContext({ env: { ...env } });
    owner = (await createSignedInUser(ctx)).user;
  });
  afterEach(() => ctx.close());

  async function grantFor(files: Record<string, string | Buffer>, grantMode: GrantMode) {
    const { version } = await publishFiles(ctx, owner, files);
    return (await createGrant(ctx.deps, { versionId: version.id, mode: grantMode, user: owner }))
      .token;
  }

  const get = (token: string, path: string, headers: Record<string, string> = {}) =>
    fetchContent(ctx, token, path, { headers });

  /** The content headers every answer carries, and the one every answer for a PDF adds. */
  function expectPdfHeaders(r: Response): void {
    expect(r.headers.get('vary')).toBe('Sec-Fetch-Dest');
    expect(r.headers.get('content-security-policy')).toBe(single ? CONTENT_SANDBOX_CSP : null);
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
  }

  test('a frame gets the viewer page; any other load gets the file, by range too', async () => {
    const token = await grantFor({ 'report.pdf': PDF }, 'raw');
    const fileUrl = contentUrl(ctx.deps.config, token, 'report.pdf');
    const page = renderPdfViewerPage({
      title: 'report.pdf',
      fileUrl,
      baseUrl: contentBaseUrl(ctx.deps.config, token),
    });

    // The entry at the grant's root and the file at its own path: the same page, which names
    // the file's own URL.
    for (const [path, destination] of [
      ['', 'iframe'],
      ['report.pdf', 'iframe'],
      ['report.pdf', 'frame'],
    ] as const) {
      const r = await get(token, path, dest(destination));
      expect(r.status, `${path} in an ${destination}`).toBe(200);
      expect(r.headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(r.headers.get('etag')).toBe(`"${sha256(page)}"`);
      expect(r.headers.get('accept-ranges')).toBeNull();
      expectPdfHeaders(r);
      // A raw grant never gets the annotator.
      expect(await r.text()).toBe(page);
    }

    for (const destination of NOT_A_FRAME) {
      const r = await get(token, 'report.pdf', dest(destination));
      expect(r.status, String(destination)).toBe(200);
      expect(r.headers.get('content-type')).toBe('application/pdf');
      expect(r.headers.get('etag')).toBe(`"${sha256(PDF)}"`);
      expect(r.headers.get('accept-ranges')).toBe('bytes');
      expectPdfHeaders(r);
      expect(Buffer.from(await r.arrayBuffer()).equals(PDF)).toBe(true);
    }

    // PDF.js reads a large file by ranges, from the page's opaque origin.
    const opaque = { origin: 'null', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'cors' };
    const range = await get(token, 'report.pdf', {
      ...opaque,
      ...dest('empty'),
      range: 'bytes=0-7',
    });
    expect(range.status).toBe(206);
    expect(range.headers.get('content-range')).toBe(`bytes 0-7/${PDF.length}`);
    expect(range.headers.get('access-control-expose-headers')).toContain('Content-Range');
    expectPdfHeaders(range);
    expect(Buffer.from(await range.arrayBuffer()).toString('latin1')).toBe('%PDF-1.4');
    const unsatisfiable = await get(token, 'report.pdf', { range: `bytes=${PDF.length}-` });
    expect(unsatisfiable.status).toBe(416);
    expectPdfHeaders(unsatisfiable);
  });

  test('every answer for a PDF varies on Sec-Fetch-Dest: 304s and HEAD too', async () => {
    const token = await grantFor({ 'report.pdf': PDF }, 'raw');
    const framed = await get(token, 'report.pdf', dest('iframe'));
    const pageTag = framed.headers.get('etag') ?? '';
    const notModified = await get(token, 'report.pdf', {
      ...dest('iframe'),
      'if-none-match': pageTag,
    });
    expect(notModified.status).toBe(304);
    expectPdfHeaders(notModified);
    // The page's tag is not the file's: a top-level load sends it and gets the file.
    const file = await get(token, 'report.pdf', { ...dest('document'), 'if-none-match': pageTag });
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('application/pdf');
    const fileNotModified = await get(token, 'report.pdf', {
      'if-none-match': `"${sha256(PDF)}"`,
    });
    expect(fileNotModified.status).toBe(304);
    expectPdfHeaders(fileNotModified);

    for (const destination of ['iframe', 'document']) {
      const head = await fetchContent(ctx, token, 'report.pdf', {
        method: 'HEAD',
        headers: dest(destination),
      });
      expect(head.status).toBe(200);
      expectPdfHeaders(head);
      expect(await head.text()).toBe('');
    }

    // Any other file keeps its headers as they were.
    const other = await grantFor({ 'index.html': '<p>x</p>', 'a.css': 'p{}' }, 'raw');
    expect((await get(other, 'a.css', dest('style'))).headers.get('vary')).toBeNull();
  });

  test('in a review grant the page carries the annotator, as a Markdown page does', async () => {
    const token = await grantFor({ 'index.html': '<p>x</p>', 'docs/plan.pdf': PDF }, 'review');
    const r = await get(token, 'docs/plan.pdf', dest('iframe'));
    const body = await r.text();
    const tag = annotatorTag(contentBaseUrl(ctx.deps.config, token));
    expect(body.split(tag)).toHaveLength(2);
    expect(body).toMatch(
      new RegExp(`^<!doctype html><html ${READ_ONLY_ATTRIBUTE}><head><script src=`),
    );
    expect(body).toContain(`data-file="${contentUrl(ctx.deps.config, token, 'docs/plan.pdf')}"`);
    expect(r.headers.get('etag')).toBe(`"${sha256(body)}"`);
    expectPdfHeaders(r);
    // The file itself is never changed.
    const file = await get(token, 'docs/plan.pdf', dest('empty'));
    expect(Buffer.from(await file.arrayBuffer()).equals(PDF)).toBe(true);
  });

  test('the viewer files are served under __pinwall/pdf/ in every grant, and nothing else', async () => {
    const token = await grantFor({ 'report.pdf': PDF }, 'raw');
    const opaque = { origin: 'null', 'sec-fetch-site': 'cross-site' };
    for (const [path, type] of [
      ['viewer.mjs', 'text/javascript; charset=utf-8'],
      ['viewer.css', 'text/css; charset=utf-8'],
      ['pdf.worker.mjs', 'text/javascript; charset=utf-8'],
      ['cmaps/UniGB-UCS2-H.bcmap', 'application/octet-stream'],
      ['standard_fonts/FoxitSymbol.pfb', 'application/octet-stream'],
      ['wasm/openjpeg.wasm', 'application/wasm'],
      ['iccs/CGATS001Compat-v2-micro.icc', 'application/octet-stream'],
      ['images/annotation-note.svg', 'image/svg+xml'],
    ] as const) {
      const r = await get(token, `${PDF_VIEWER_PATH}${path}`, opaque);
      expect(r.status, path).toBe(200);
      expect(r.headers.get('content-type'), path).toBe(type);
      expect(r.headers.get('access-control-allow-origin')).toBe('*');
      const body = Buffer.from(await r.arrayBuffer());
      expect(body.equals(await readFile(join(VIEWER_DIST, path))), path).toBe(true);
      expect(r.headers.get('content-length')).toBe(String(body.length));
    }
    for (const path of [
      `${PDF_VIEWER_PATH}`,
      `${PDF_VIEWER_PATH}nope.mjs`,
      `${PDF_VIEWER_PATH}cmaps`,
      `${PDF_VIEWER_PATH}cmaps/`,
      `${PDF_VIEWER_PATH}..%2fannotator.js`,
      `${PDF_VIEWER_PATH}cmaps/..%2f..%2fannotator.js`,
      `${PDF_VIEWER_PATH}standard_fonts/LiberationSans-Regular.ttf`,
      '__pinwall/pdfx/viewer.mjs',
      '__pinwall/viewer.mjs',
    ]) {
      expect((await get(token, path)).status, path).toBe(404);
    }
  });
});
