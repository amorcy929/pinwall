import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { buildPdfViewer } from '@pinwall/pdf-viewer/build';

/** The PDF viewer package, whose `dist/` `pdfViewerAsset()` reads when not run from the bundle. */
const PACKAGE = dirname(createRequire(import.meta.url).resolve('@pinwall/pdf-viewer/build'));

/**
 * Builds the PDF viewer from its current sources into `packages/pdf-viewer/dist/`, as
 * `pnpm --filter @pinwall/pdf-viewer build` does. It is built in a folder of its own (under the
 * ignored `.build/`), which then takes the place of `dist/`, so no reader finds it half built.
 */
export async function ensurePdfViewerBuilt(): Promise<void> {
  await mkdir(join(PACKAGE, '.build'), { recursive: true });
  const next = await mkdtemp(join(PACKAGE, '.build', 'dist-'));
  try {
    await buildPdfViewer({ outDir: next });
    await rm(join(PACKAGE, 'dist'), { recursive: true, force: true });
    await rename(next, join(PACKAGE, 'dist'));
  } finally {
    await rm(next, { recursive: true, force: true });
  }
}
