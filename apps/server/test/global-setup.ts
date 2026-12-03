import { ensureAnnotatorBuilt } from './helpers/annotator-build.ts';
import { ensurePdfViewerBuilt } from './helpers/pdf-viewer-build.ts';

/**
 * Content tests serve `__pinwall/annotator.js` from the annotator's build output and the PDF
 * viewer from its own: refresh both once.
 */
export default async function setup(): Promise<void> {
  await Promise.all([ensureAnnotatorBuilt(), ensurePdfViewerBuilt()]);
}
