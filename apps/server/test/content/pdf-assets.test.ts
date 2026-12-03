import { expect, test, vi } from 'vitest';
import { pdfViewerAsset } from '../../src/content/pdf-assets.ts';

// The build output is missing: resolving it fails as it would with no `dist/viewer.mjs`.
vi.mock('node:module', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:module')>()),
  createRequire: () => ({
    resolve: () => {
      throw Object.assign(new Error('Cannot find module'), { code: 'MODULE_NOT_FOUND' });
    },
  }),
}));

test('run from source without the PDF viewer built, its files name the command that builds it', () => {
  expect(() => pdfViewerAsset('viewer.mjs')).toThrow(
    'The PDF viewer is not built: run `pnpm --filter @pinwall/pdf-viewer build`',
  );
});
