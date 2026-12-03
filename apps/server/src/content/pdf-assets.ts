import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ReservedAsset } from './hooks.ts';
import { contentTypeFor } from './mime.ts';

/**
 * The folder beside the bundled server that holds the PDF viewer's files: `build.mjs` defines it
 * when it bundles the server and copies the viewer there, so the shipped server never reads
 * `packages/pdf-viewer`. Undefined when run from source.
 */
declare const __PINWALL_PDF_VIEWER_DIR__: string | undefined;

/** Each file of the viewer, by its path in the folder (`/`-separated), once listed. */
let files: Map<string, string> | undefined;
const bodies = new Map<string, Buffer>();

/**
 * The folder of the viewer's files: beside the bundled server, else (run from source: tests,
 * `tsx`) `@pinwall/pdf-viewer`'s build output.
 */
function viewerDir(): string {
  if (typeof __PINWALL_PDF_VIEWER_DIR__ === 'string') {
    return fileURLToPath(new URL(`./${__PINWALL_PDF_VIEWER_DIR__}/`, import.meta.url));
  }
  try {
    return dirname(createRequire(import.meta.url).resolve('@pinwall/pdf-viewer/dist/viewer.mjs'));
  } catch (cause) {
    throw new Error('The PDF viewer is not built: run `pnpm --filter @pinwall/pdf-viewer build`', {
      cause,
    });
  }
}

/** Lists the viewer's files once: what is not in the folder then is never served. */
function listFiles(): Map<string, string> {
  if (files !== undefined) return files;
  const dir = viewerDir();
  const listed = new Map<string, string>();
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    listed.set(relative(dir, path).split(sep).join('/'), path);
  }
  files = listed;
  return listed;
}

/**
 * The file at `path` in the PDF viewer's folder, served under `<grant base>/__pinwall/pdf/` in
 * every grant, or undefined when the folder has none there. Only the files the folder held when
 * it was first read are known, so no path can name anything else; each is read once, then kept
 * (the whole folder is a few megabytes).
 */
export function pdfViewerAsset(path: string): ReservedAsset | undefined {
  const file = listFiles().get(path);
  if (file === undefined) return undefined;
  return {
    contentType: contentTypeFor(path),
    body: () => {
      let body = bodies.get(path);
      if (body === undefined) {
        body = readFileSync(file);
        bodies.set(path, body);
      }
      return body;
    },
  };
}
