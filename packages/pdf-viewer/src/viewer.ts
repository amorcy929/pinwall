/**
 * Pinwall's PDF viewer: the script of the page the server answers with when a frame loads a PDF
 * of a grant (`apps/server/src/content/pdf-page.ts`). It shows the PDF read-only with PDF.js's
 * viewer components: the pages scroll, render as they come into view, and keep their text
 * (selectable) and links; nothing of the PDF runs or changes (no scripts, no form filling, no
 * XFA, no editing). Everything comes from the grant: the PDF from its URL, PDF.js's files from
 * the folder this script is served from (`__pinwall/pdf/`), never from another site.
 */
import './pdfjs-global.ts';
import {
  AnnotationEditorType,
  AnnotationMode,
  GlobalWorkerOptions,
  getDocument,
  VerbosityLevel,
} from 'pdfjs-dist';
import { EventBus, LinkTarget, PDFLinkService, PDFViewer } from 'pdfjs-dist/web/pdf_viewer.mjs';
import { bindControls, failureMessage } from './controls.ts';
import { startWorker } from './worker.ts';

/** The folder of this script, where PDF.js's worker, character maps, fonts and wasm are. */
const ASSETS = new URL('./', import.meta.url).href;

/** PDF.js's zoom that fits the page's width to the frame: the zoom the viewer opens at. */
const FIT_WIDTH = 'page-width';

/** The element `selector` finds under `root`, which the page always has. */
function part<T extends Element>(root: ParentNode, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (found === null) throw new Error(`The PDF viewer page has no ${selector}`);
  return found;
}

/**
 * PDF.js's worker: a real one, else (where none can start) its message handler loaded on this
 * thread, which PDF.js then uses in its place.
 */
async function useWorker(): Promise<void> {
  const url = `${ASSETS}pdf.worker.mjs`;
  const worker = await startWorker(url);
  if (worker !== null) GlobalWorkerOptions.workerPort = worker;
  else await import(/* @vite-ignore */ url);
}

/** Opens the PDF of the page whose root is `root`, or says why it cannot be shown. */
async function open(root: HTMLElement): Promise<void> {
  const container = part<HTMLDivElement>(root, '[data-scroll]');
  const eventBus = new EventBus();
  // The sandbox lets popups escape it: a link of the PDF opens a new tab that knows nothing of
  // this page, and an address other than http(s), mailto, tel and ftp never becomes a link.
  const linkService = new PDFLinkService({
    eventBus,
    externalLinkTarget: LinkTarget.BLANK,
    externalLinkRel: 'noopener noreferrer',
  });
  const viewer = new PDFViewer({
    container,
    viewer: part<HTMLDivElement>(container, '.pdfViewer'),
    eventBus,
    linkService,
    // Links and the look of annotations, without form fields to fill or anything to edit; no
    // scripting manager is given, so a PDF's scripts never run.
    annotationMode: AnnotationMode.ENABLE,
    annotationEditorMode: AnnotationEditorType.DISABLE,
    imageResourcesPath: `${ASSETS}images/`,
  });
  linkService.setViewer(viewer);

  const controls = bindControls(root, {
    zoomOut: () => viewer.decreaseScale(),
    zoomIn: () => viewer.increaseScale(),
    fitWidth: () => {
      viewer.currentScaleValue = FIT_WIDTH;
    },
  });
  const show = () =>
    controls.show({
      page: viewer.currentPageNumber,
      pages: viewer.pagesCount,
      scale: viewer.currentScale,
      fitWidth: viewer.currentScaleValue === FIT_WIDTH,
    });
  eventBus.on('pagesinit', () => {
    viewer.currentScaleValue = FIT_WIDTH;
    // Fitting scrolls the first page's own top edge to the top of the frame: start above it.
    container.scrollTop = 0;
    controls.loaded();
    show();
  });
  eventBus.on('pagechanging', show);
  eventBus.on('scalechanging', show);

  // Fitting to width follows the frame as it is resized (another device size, say). Only a new
  // width counts: the scroll bar keeps its gutter (the stylesheet), so zooming never changes it.
  let width = container.clientWidth;
  new ResizeObserver(() => {
    if (container.clientWidth === width) return;
    width = container.clientWidth;
    if (viewer.currentScaleValue === FIT_WIDTH) viewer.currentScaleValue = FIT_WIDTH;
  }).observe(container);

  try {
    await useWorker();
    const pdf = await getDocument({
      url: root.dataset.file ?? '',
      // Packed character maps, for text in CJK fonts the PDF does not embed.
      cMapUrl: `${ASSETS}cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${ASSETS}standard_fonts/`,
      wasmUrl: `${ASSETS}wasm/`,
      iccUrl: `${ASSETS}iccs/`,
      enableXfa: false,
      // Rendering stays on this thread: a renderer worker would be one more to start.
      disableWorkerRendering: true,
      verbosity: VerbosityLevel.ERRORS,
    }).promise;
    viewer.setDocument(pdf);
    linkService.setDocument(pdf);
  } catch (error) {
    controls.fail(failureMessage(root, error));
  }
}

const root = document.querySelector<HTMLElement>('[data-pw-pdf]');
if (root !== null) void open(root);
