import { READ_ONLY_ATTRIBUTE } from '@pinwall/shared/protocol';
import { t } from '../lib/i18n.ts';
import { RESERVED_DIR } from '../publish/paths.ts';

/**
 * The folder of a grant that holds the PDF viewer (the build of `@pinwall/pdf-viewer`), under the
 * grant's base URL.
 */
export const PDF_VIEWER_PATH = `${RESERVED_DIR}/pdf/`;

const ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char);
}

/**
 * The bar's icons, drawn with the stylesheet's stroke (`viewer.css` of the viewer): a minus, a
 * plus, and two arrows apart between two edges.
 */
const ICONS = {
  'zoom-out': '<path d="M3.5 8h9"/>',
  'zoom-in': '<path d="M3.5 8h9M8 3.5v9"/>',
  'fit-width': '<path d="M1.75 3v10M14.25 3v10M4.5 8h7M6.5 6l-2 2 2 2M9.5 6l2 2-2 2"/>',
} as const;

function button(action: keyof typeof ICONS, label: string, pressed?: boolean): string {
  const name = escapeHtml(label);
  return (
    `<button type="button" class="pw-pdf-button" data-action="${action}" aria-label="${name}" ` +
    `title="${name}"${pressed === undefined ? '' : ` aria-pressed="${pressed}"`} disabled>` +
    `<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">${ICONS[action]}</svg></button>`
  );
}

/**
 * The page a frame gets in place of a PDF: Pinwall's PDF viewer, which shows the PDF read-only
 * with PDF.js, from files under `PDF_VIEWER_PATH`. The browser's own PDF viewer never opens in
 * the sandboxed frame content runs in, so the page brings one of its own.
 *
 * `fileUrl` is the PDF's own URL in the grant (the page fetches it, by range when it is large);
 * `baseUrl` is the grant's base URL; `title` is the file's name. The root element carries
 * `READ_ONLY_ATTRIBUTE`, so the annotator of a review grant tells the viewer the page takes no
 * comments: there is nothing stable to anchor one to in pages that render as they scroll. The
 * root of the viewer (`[data-pw-pdf]`) carries the PDF's URL and the strings the script fills in
 * or shows; the bar's controls stay disabled until the PDF is shown.
 */
export function renderPdfViewerPage(o: {
  title: string;
  fileUrl: string;
  baseUrl: string;
}): string {
  const assets = escapeHtml(`${o.baseUrl}${PDF_VIEWER_PATH}`);
  const data = {
    'data-file': o.fileUrl,
    'data-page-count': t('content.pdf.pageCount'),
    'data-page-label': t('content.pdf.pageCountLabel'),
    'data-failed': t('content.pdf.failed'),
    'data-password': t('content.pdf.password'),
  };
  const attributes = Object.entries(data)
    .map(([name, value]) => ` ${name}="${escapeHtml(value)}"`)
    .join('');
  return (
    `<!doctype html><html ${READ_ONLY_ATTRIBUTE}><head><meta charset="utf-8">` +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="color-scheme" content="light dark">' +
    `<title>${escapeHtml(o.title)}</title>` +
    `<link rel="stylesheet" href="${assets}viewer.css">` +
    `<script type="module" src="${assets}viewer.mjs"></script></head>` +
    `<body><div class="pw-pdf" data-pw-pdf data-state="loading"${attributes}>` +
    `<div class="pw-pdf-bar" role="group" aria-label="${escapeHtml(t('content.pdf.controls'))}">` +
    '<p class="pw-pdf-count" data-count hidden></p>' +
    button('zoom-out', t('content.pdf.zoomOut')) +
    button('zoom-in', t('content.pdf.zoomIn')) +
    button('fit-width', t('content.pdf.fitWidth'), true) +
    '</div>' +
    '<div class="pw-pdf-scroll" data-scroll tabindex="0"><div class="pdfViewer"></div></div>' +
    `<p class="pw-pdf-status" data-status role="status">${escapeHtml(t('content.pdf.loading'))}</p>` +
    '</div></body></html>'
  );
}
