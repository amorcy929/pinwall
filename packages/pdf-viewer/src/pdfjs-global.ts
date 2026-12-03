/**
 * PDF.js's viewer components (`pdfjs-dist/web/pdf_viewer.mjs`) take the library from
 * `globalThis.pdfjsLib` as they load, rather than importing it. `viewer.ts` imports this module
 * before them, and modules run in the order they are imported (in the bundle too), so the global
 * is there when they look.
 */
import * as pdfjsLib from 'pdfjs-dist';

(globalThis as { pdfjsLib?: typeof pdfjsLib }).pdfjsLib = pdfjsLib;
