/** A license file that covers part of pdfjs-dist beyond the package's own license. */
export interface PartLicense {
  /** The license file, as an absolute path. */
  file: string;
  /** Its SPDX expression. */
  license: string;
  /** What of pdfjs-dist it covers, in a few words. */
  covers: string;
}

/**
 * Builds the PDF viewer into `outDir` (`dist/` by default, emptied first): `viewer.mjs`,
 * `viewer.css`, `pdf.worker.mjs` and the folders PDF.js fetches from. Returns every file of
 * another package that ends up in it, and the license files that cover parts of pdfjs-dist.
 */
export function buildPdfViewer(options?: {
  outDir?: string;
  minify?: boolean;
}): Promise<{ inputs: string[]; licenses: PartLicense[] }>;
