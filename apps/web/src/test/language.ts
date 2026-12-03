import { afterEach } from 'vitest';
import i18n from '../i18n.ts';
import { type Catalog, registerCatalog, SOURCE_LANGUAGE } from '../lib/language.ts';
import german from './catalogs/de.json';

/**
 * A few German strings standing in for a translation, which Pinwall does not ship yet. German
 * also writes dates and numbers its own way ("10.11.2026", "1,5 MB"), so tests can see them
 * follow the language. Every other key falls back to English. `web.profile.save` is written as
 * empty, as a string not translated yet is, and `auth.wrongPassword` is a server string the app
 * must not load.
 */
export const FIXTURE_LANGUAGE = 'de';
export const FIXTURE_CATALOG: Catalog = german;

const cleanups: (() => void)[] = [];

/**
 * Adds a catalog beside English for the rest of the test (by default the German fixture),
 * loaded by `load` when the app asks for it. After the test the app is back in English, with the
 * catalog and the stored choice gone.
 */
export function addCatalog(
  tag: string = FIXTURE_LANGUAGE,
  load: () => Promise<unknown> = async () => FIXTURE_CATALOG,
): void {
  cleanups.push(registerCatalog(tag, load), () => i18n.removeResourceBundle(tag, 'translation'));
}

afterEach(async () => {
  if (cleanups.length === 0) return;
  await i18n.changeLanguage(SOURCE_LANGUAGE);
  for (const cleanup of cleanups.splice(0)) cleanup();
  localStorage.removeItem('pinwall:language');
});
