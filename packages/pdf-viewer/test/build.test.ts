// @vitest-environment node
// esbuild's API checks its own Uint8Arrays, which jsdom's globals would replace.

import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { buildPdfViewer } from '../build.mjs';

let outDir = '';
let built: Awaited<ReturnType<typeof buildPdfViewer>>;
let files: string[] = [];

beforeAll(async () => {
  outDir = await mkdtemp(join(tmpdir(), 'pinwall-pdf-viewer-'));
  built = await buildPdfViewer({ outDir });
  const entries = await readdir(outDir, { recursive: true, withFileTypes: true });
  files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(outDir, join(entry.parentPath, entry.name)).split('\\').join('/'))
    .sort();
}, 60_000);

afterAll(async () => {
  await rm(outDir, { recursive: true, force: true });
});

test('the folder holds the page script and stylesheet, the worker and what PDF.js fetches', () => {
  for (const file of [
    'viewer.mjs',
    'viewer.css',
    'pdf.worker.mjs',
    'cmaps/UniGB-UCS2-H.bcmap',
    'cmaps/Adobe-GB1-UCS2.bcmap',
    'cmaps/UniJIS-UCS2-H.bcmap',
    'cmaps/UniKS-UCS2-H.bcmap',
    'standard_fonts/FoxitSymbol.pfb',
    'standard_fonts/FoxitDingbats.pfb',
    'wasm/openjpeg.wasm',
    'wasm/jbig2.wasm',
    'wasm/qcms_bg.wasm',
    'iccs/CGATS001Compat-v2-micro.icc',
    'images/annotation-note.svg',
    'images/annotation-noicon.svg',
  ]) {
    expect(files).toContain(file);
  }
});

test('nothing whose license Pinwall does not ship is copied', () => {
  // The Liberation fonts (GPL-2.0 with a font exception), QuickJS (a PDF's scripts) and PDF.js's
  // images (partly MPL-2.0) stay out, and no license file is served.
  expect(files.filter((file) => /liberation|quickjs|license/i.test(file))).toEqual([]);
  expect(files.filter((file) => file.startsWith('images/'))).toEqual(
    expect.arrayContaining(['images/annotation-note.svg']),
  );
  for (const file of files.filter((f) => f.startsWith('images/'))) {
    expect(file).toMatch(/^images\/annotation-\w+\.svg$/);
  }
});

test('the shipped scripts never build code from strings', async () => {
  // PDF.js 6 has no `isEvalSupported` any more: it draws glyphs without compiling them.
  for (const file of files.filter((f) => /\.m?js$/.test(f))) {
    const code = await readFile(join(outDir, file), 'utf8');
    expect(code, file).not.toMatch(/\bnew Function\s*\(|[^.\w$]eval\s*\(/);
  }
});

test('the stylesheet loads no image the viewer does not ship', async () => {
  const css = await readFile(join(outDir, 'viewer.css'), 'utf8');
  const urls = [...css.matchAll(/url\(\s*["']?([^"')]+)/g)].map((match) => match[1] ?? '');
  // PDF.js's own rules name its images; the one rule the viewer uses is drawn without one.
  expect(urls.filter((url) => !url.startsWith('data:') && !url.startsWith('#'))).not.toEqual([]);
  expect(css).toMatch(/\.pdfViewer \.page\.loadingIcon:after\{[^}]*background:none/);
});

test('the build names every file of pdfjs-dist it ships, and the licenses of its parts', () => {
  expect(built.inputs.every((input) => isAbsolute(input))).toBe(true);
  const fromPdfjs = built.inputs.filter((input) => input.includes('pdfjs-dist'));
  for (const part of ['build/pdf.mjs', 'web/pdf_viewer.mjs', 'web/pdf_viewer.css']) {
    expect(fromPdfjs.some((input) => input.endsWith(part))).toBe(true);
  }
  expect(fromPdfjs.some((input) => input.endsWith('build/pdf.worker.min.mjs'))).toBe(true);
  expect(fromPdfjs.some((input) => input.endsWith('cmaps/UniGB-UCS2-H.bcmap'))).toBe(true);
  expect(built.licenses.map(({ license }) => license)).toEqual([
    'BSD-3-Clause',
    'BSD-3-Clause',
    'BSD-3-Clause AND Apache-2.0',
    'Apache-2.0',
    'BSD-2-Clause',
    'BSD-2-Clause',
    'MIT',
    'MIT',
    'CC0-1.0',
  ]);
  for (const { file } of built.licenses) expect(isAbsolute(file)).toBe(true);
});
