// Builds Pinwall's PDF viewer into one folder, which the server serves under
// `<grant base>/__pinwall/pdf/`: the page script (src/viewer.ts, with PDF.js's library and
// viewer components bundled in) and its stylesheet, PDF.js's worker, and the files PDF.js fetches
// as a PDF needs them (character maps, fonts, image decoders, a color profile), with a note icon
// of Pinwall's own. Run directly, it writes dist/.
import { copyFile, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { build } from 'esbuild';

const here = import.meta.dirname;
const pdfjs = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));

/**
 * The files of pdfjs-dist served as they are, besides the library the script bundles: each group
 * is a folder of the package, what of it is copied, where to, and the license files that cover
 * it beyond PDF.js's own (Apache-2.0, the package's LICENSE). Nothing else of those folders is
 * copied. Left out on purpose:
 * - the Liberation fonts of standard_fonts/, under GPL-2.0 with a font exception, which Pinwall
 *   does not ship. PDF.js draws a PDF's Helvetica and Arial with a font of the reader's system
 *   anyway (they are the last of its choices), and a browser with none uses its sans-serif;
 * - wasm/quickjs-*, which runs a PDF's scripts, and the viewer never does;
 * - web/images/, partly under MPL-2.0: the stylesheet draws what the viewer needs itself, and
 *   the notes of a PDF get Pinwall's icon (NOTE_ICON).
 */
export const PDFJS_FILES = [
  { dir: 'build', match: /^pdf\.worker\.min\.mjs$/, rename: () => 'pdf.worker.mjs', licenses: [] },
  {
    dir: 'cmaps',
    match: /\.bcmap$/,
    licenses: [{ file: 'cmaps/LICENSE', license: 'BSD-3-Clause', covers: 'character maps' }],
  },
  {
    dir: 'standard_fonts',
    match: /^Foxit\w+\.pfb$/,
    licenses: [
      { file: 'standard_fonts/LICENSE_FOXIT', license: 'BSD-3-Clause', covers: 'Foxit fonts' },
    ],
  },
  {
    dir: 'wasm',
    match: /^jbig2(?:\.wasm|_nowasm_fallback\.js)$/,
    licenses: [
      {
        file: 'wasm/LICENSE_JBIG2',
        license: 'BSD-3-Clause AND Apache-2.0',
        covers: 'JBIG2 decoder (PDFium)',
      },
      { file: 'wasm/LICENSE_PDFJS_JBIG2', license: 'Apache-2.0', covers: 'JBIG2 decoder build' },
    ],
  },
  {
    dir: 'wasm',
    match: /^openjpeg(?:\.wasm|_nowasm_fallback\.js)$/,
    licenses: [
      { file: 'wasm/LICENSE_OPENJPEG', license: 'BSD-2-Clause', covers: 'JPEG 2000 decoder' },
      {
        file: 'wasm/LICENSE_PDFJS_OPENJPEG',
        license: 'BSD-2-Clause',
        covers: 'JPEG 2000 decoder build',
      },
    ],
  },
  {
    dir: 'wasm',
    match: /^qcms_bg\.wasm$/,
    licenses: [
      { file: 'wasm/LICENSE_QCMS', license: 'MIT', covers: 'color management (qcms)' },
      { file: 'wasm/LICENSE_PDFJS_QCMS', license: 'MIT', covers: 'color management build' },
    ],
  },
  {
    dir: 'iccs',
    match: /\.icc$/,
    licenses: [{ file: 'iccs/LICENSE', license: 'CC0-1.0', covers: 'CMYK color profile' }],
  },
];

/**
 * The icon PDF.js shows for a note of the PDF (a text or file annotation): it asks for
 * `annotation-<name>.svg` under `imageResourcesPath`, by the icon name the PDF gives. Each name
 * PDF.js has an icon for gets this one; `noicon` (a note that wants none) gets an empty image.
 */
const NOTE_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" width="20" height="20">' +
  '<path d="M3 2.5h14a.5.5 0 0 1 .5.5v9.5l-5 5H3a.5.5 0 0 1-.5-.5V3a.5.5 0 0 1 .5-.5z" fill="#ffd75e" stroke="#9a6f00"/>' +
  '<path d="M12.5 17.5v-4.5a.5.5 0 0 1 .5-.5h4.5" fill="#f1c232" stroke="#9a6f00" stroke-linejoin="round"/>' +
  '<path d="M5.5 6.5h9M5.5 9.5h9M5.5 12.5h4.5" stroke="#9a6f00" stroke-linecap="round"/></svg>';
const NOTE_NAMES = [
  'check',
  'comment',
  'help',
  'insert',
  'key',
  'newparagraph',
  'note',
  'paperclip',
  'paragraph',
  'pushpin',
];
const NO_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>';

/** Copies the files of `PDFJS_FILES` into `outDir`; returns what it copied, as absolute paths. */
async function copyPdfjsFiles(outDir) {
  const copied = [];
  for (const group of PDFJS_FILES) {
    const names = (await readdir(join(pdfjs, group.dir))).filter((name) => group.match.test(name));
    if (names.length === 0) throw new Error(`pdfjs-dist/${group.dir} has no file to copy`);
    const target = group.dir === 'build' ? outDir : join(outDir, group.dir);
    await mkdir(target, { recursive: true });
    for (const name of names) {
      const from = join(pdfjs, group.dir, name);
      await copyFile(from, join(target, group.rename?.(name) ?? name));
      copied.push(from);
    }
  }
  return copied;
}

/**
 * Builds the viewer into `outDir` (emptied first), minified unless `minify` is false. Returns
 * every file of another package that ends up in it (`inputs`: what esbuild bundled and what was
 * copied, as absolute paths), and the license files that cover parts of pdfjs-dist beyond its
 * own license (`licenses`: each with its absolute path, its SPDX expression and what it covers),
 * for the license check and the third-party notices.
 */
export async function buildPdfViewer({ outDir = join(here, 'dist'), minify = true } = {}) {
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  const { metafile } = await build({
    absWorkingDir: here,
    entryPoints: ['src/viewer.ts', 'src/viewer.css'],
    outdir: outDir,
    outExtension: { '.js': '.mjs' },
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    minify,
    // PDF.js's stylesheet names images the viewer does not ship (see PDFJS_FILES): they stay
    // URLs, of rules for parts of PDF.js the viewer never shows.
    external: ['*.svg', '*.gif'],
    metafile: true,
    logLevel: 'warning',
  });
  const copied = await copyPdfjsFiles(outDir);
  await mkdir(join(outDir, 'images'), { recursive: true });
  for (const name of NOTE_NAMES) {
    await writeFile(join(outDir, 'images', `annotation-${name}.svg`), NOTE_ICON);
  }
  await writeFile(join(outDir, 'images', 'annotation-noicon.svg'), NO_ICON);
  const bundled = Object.keys(metafile.inputs).map((input) => resolve(here, input));
  return {
    inputs: [...bundled, ...copied],
    licenses: PDFJS_FILES.flatMap((group) =>
      group.licenses.map((entry) => ({ ...entry, file: join(pdfjs, entry.file) })),
    ),
  };
}

if (import.meta.main) await buildPdfViewer();
