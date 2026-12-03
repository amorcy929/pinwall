import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import en from '@pinwall/shared/i18n/en.json';
import { isTranslatable, WEB_SHARED_KEYS } from '@pinwall/shared/i18n/translatable';
import { expect, test } from 'vitest';

/** The app's own code: every file under `dir`, but not the tests or their helpers in `skip`. */
function sourceFiles(dir: string, skip: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return path === skip ? [] : sourceFiles(path, skip);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

const src = import.meta.dirname;
const sources = sourceFiles(src, join(src, 'test')).map((path) => ({
  path: path.slice(src.length + 1),
  text: readFileSync(path, 'utf8'),
}));

const catalog: Readonly<Record<string, string>> = en;

/** Whether `name` is a key of en.json, or the base of one with plural forms. */
const isKey = (name: string) =>
  Object.hasOwn(catalog, name) || Object.hasOwn(catalog, `${name}_other`);

/** Every quoted word that looks like a key: `'web.profile.title'`, `"app.name"`. */
const QUOTED = /(['"`])([a-z][\w-]*(?:\.[\w-]+)+)\1/g;
/** The fixed start of a key built in a template: `web.error.` in `` `web.error.${code}` ``. */
const TEMPLATE = /`([a-z][\w-]*(?:\.[\w-]*)*\.)\$\{/g;

// A translation holds only the keys of @pinwall/shared/i18n/translatable, and the app shows
// English for every other one. A key the app renders outside that set would never translate.
test('every key the web app names is one a translation can hold', () => {
  const outside = sources.flatMap(({ path, text }) =>
    [...text.matchAll(QUOTED)]
      .map((match) => match[2] ?? '')
      .filter((name) => isKey(name) && !isTranslatable(name))
      .map((name) => `${path}: ${name}`),
  );
  expect(outside).toEqual([]);
});

test('every key the web app builds from parts is under web.', () => {
  const outside = sources.flatMap(({ path, text }) =>
    [...text.matchAll(TEMPLATE)]
      .map((match) => match[1] ?? '')
      .filter((prefix) => Object.keys(catalog).some((key) => key.startsWith(prefix)))
      .filter((prefix) => !isTranslatable(prefix))
      .map((prefix) => `${path}: ${prefix}…`),
  );
  expect(outside).toEqual([]);
});

test('every shared key is still rendered by the web app', () => {
  const named = new Set(sources.flatMap(({ text }) => [...text.matchAll(QUOTED)].map((m) => m[2])));
  expect([...WEB_SHARED_KEYS].filter((key) => !named.has(key))).toEqual([]);
});
