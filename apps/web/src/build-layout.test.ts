import { join } from 'node:path';
import { build, type Plugin } from 'vite';
import { expect, test } from 'vitest';

/** What the tests read of a chunk Vite built. */
interface Chunk {
  type: string;
  fileName: string;
  isEntry: boolean;
  moduleIds: string[];
  /** The chunks it imports statically, which load with it. */
  imports: string[];
  /** The chunks it imports with `import()`, which load when it asks for them. */
  dynamicImports: string[];
}

/** Builds the app the way `pnpm build` does, in memory, with `plugins` added. */
async function buildChunks(plugins: Plugin[] = []): Promise<Chunk[]> {
  const result = (await build({
    root: join(import.meta.dirname, '..'),
    configFile: join(import.meta.dirname, '..', 'vite.config.ts'),
    logLevel: 'silent',
    build: { write: false },
    plugins,
  })) as unknown as { output: Chunk[] } | { output: Chunk[] }[];
  const { output } = Array.isArray(result) ? (result[0] as { output: Chunk[] }) : result;
  return output.filter((file) => file.type === 'chunk');
}

const inPackage = (name: string) => (chunk: Chunk) =>
  chunk.moduleIds.some((id) => id.includes(`/node_modules/${name}/`));

test('react, react-dom and react-router share one vendor chunk, apart from the entry', async () => {
  const chunks = await buildChunks();
  const entry = chunks.find((chunk) => chunk.isEntry);
  expect(entry).toBeDefined();

  const vendor = chunks.filter(inPackage('react-dom'));
  expect(vendor.map((chunk) => chunk.fileName)).toEqual([
    expect.stringMatching(/^assets\/vendor-/),
  ]);
  expect(vendor.every(inPackage('react'))).toBe(true);
  expect(vendor.every(inPackage('react-router'))).toBe(true);
  // Each of them is in that chunk only, so an app change leaves it cached.
  expect(chunks.filter(inPackage('react')).map((chunk) => chunk.fileName)).toEqual(
    vendor.map((chunk) => chunk.fileName),
  );
  expect(chunks.filter(inPackage('react-router')).map((chunk) => chunk.fileName)).toEqual(
    vendor.map((chunk) => chunk.fileName),
  );
  expect(entry && inPackage('react-dom')(entry)).toBe(false);
  // Nothing of the app itself is in it.
  expect(vendor[0]?.moduleIds.some((id) => id.includes('/apps/web/src/'))).toBe(false);
}, 60_000);

test('zod is configured in the chunk that holds zod, so it runs before any schema is built', async () => {
  const chunks = await buildChunks();
  const configured = chunks.filter((chunk) =>
    chunk.moduleIds.some((id) => id.endsWith('/src/zod-config.ts')),
  );
  expect(configured).toHaveLength(1);
  expect(inPackage('zod')(configured[0] as Chunk)).toBe(true);
  // The schemas live elsewhere and load after it.
  expect(configured[0]?.moduleIds.some((id) => id.includes('/packages/shared/'))).toBe(false);
}, 60_000);

/**
 * Points the app's search for translations at the tests' fixture catalog (no translation ships
 * yet), so the build has one to place.
 */
const fixtureCatalogs: Plugin = {
  name: 'fixture-catalogs',
  enforce: 'pre',
  transform(code, id) {
    if (!id.endsWith('/src/lib/language.ts')) return;
    const glob = "'../../../../packages/shared/src/i18n/*.json'";
    if (!code.includes(glob)) throw new Error(`language.ts no longer looks for ${glob}`);
    return code.replace(glob, "'../test/catalogs/*.json'");
  },
};

/** The entry and every chunk it imports statically: what loads before the app starts. */
function startupChunks(chunks: Chunk[]): Set<Chunk> {
  const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  const found = new Set(chunks.filter((chunk) => chunk.isEntry));
  for (const chunk of found) {
    for (const name of chunk.imports) {
      const imported = byName.get(name);
      if (imported) found.add(imported);
    }
  }
  return found;
}

/** The chunks holding the module whose path ends with `path`. */
const holding = (chunks: Chunk[], path: string) =>
  chunks.filter((chunk) => chunk.moduleIds.some((id) => id.endsWith(path)));

/** Whether some chunk loads `chunk` on demand. */
const loadedOnDemand = (chunks: Chunk[], chunk: Chunk) =>
  chunks.some((other) => other.dynamicImports.includes(chunk.fileName));

test('English, the fallback of every language, loads with the app and never on demand', async () => {
  const chunks = await buildChunks();
  const english = holding(chunks, '/packages/shared/src/i18n/en.json');
  expect(english).toHaveLength(1);
  expect(startupChunks(chunks).has(english[0] as Chunk)).toBe(true);
  expect(loadedOnDemand(chunks, english[0] as Chunk)).toBe(false);
}, 60_000);

test('each translation is a chunk of its own, loaded on demand', async () => {
  const chunks = await buildChunks([fixtureCatalogs]);
  const german = holding(chunks, '/src/test/catalogs/de.json');
  expect(german).toHaveLength(1);
  expect(german[0]?.moduleIds).toHaveLength(1);
  expect(startupChunks(chunks).has(german[0] as Chunk)).toBe(false);
  expect(loadedOnDemand(chunks, german[0] as Chunk)).toBe(true);
}, 60_000);
