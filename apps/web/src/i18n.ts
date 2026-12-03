import en from '@pinwall/shared/i18n/en.json';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import {
  browserLanguage,
  chosenLanguage,
  loadCatalog,
  SOURCE_LANGUAGE,
  storeLanguage,
} from './lib/language.ts';

/*
 * English is bundled and is the fallback: a string a translation does not have yet shows in
 * English, never as its key, so a translation stays usable while the app gains strings. Plural
 * forms follow Intl.PluralRules for each language, so a Chinese catalog needs only `_other` where
 * English has `_one` and `_other`.
 */
void i18next.use(initReactI18next).init({
  lng: SOURCE_LANGUAGE,
  fallbackLng: SOURCE_LANGUAGE,
  resources: { en: { translation: en } },
  // An empty string is a translation not written yet: English shows instead of nothing.
  returnEmptyString: false,
  keySeparator: false,
  interpolation: { escapeValue: false },
  initAsync: false,
});

/** `<html lang dir>` name the language on screen, for screen readers, fonts and hyphenation. */
function markDocument(language: string): void {
  document.documentElement.lang = language;
  document.documentElement.dir = i18next.dir(language);
}
i18next.on('languageChanged', markDocument);
markDocument(i18next.language);

/** The latest request to show a language; an earlier one that is still loading gives way to it. */
let latest = 0;

/**
 * Shows the app in `tag`, after loading its catalog, so the page never shows a mix of the
 * languages while one loads. False when a later call took over before the catalog arrived;
 * rejects, keeping the language on screen, when the catalog does not load.
 */
export async function showLanguage(tag: string): Promise<boolean> {
  const request = ++latest;
  if (tag !== SOURCE_LANGUAGE && !i18next.hasResourceBundle(tag, 'translation')) {
    const catalog = await loadCatalog(tag);
    if (request !== latest) return false;
    i18next.addResourceBundle(tag, 'translation', catalog);
  }
  if (request !== latest) return false;
  await i18next.changeLanguage(tag);
  return true;
}

/**
 * Makes `tag` this browser's language and shows it at once; null follows the browser again.
 * Rejects, keeping both the language and the stored choice, when the catalog does not load.
 */
export async function chooseLanguage(tag: string | null): Promise<void> {
  if (await showLanguage(tag ?? browserLanguage())) storeLanguage(tag);
}

/**
 * Shows the language this browser chose, or asks for, before the app first renders. Never
 * rejects: when the catalog does not load (the browser reports the failed request), the app
 * starts in English rather than not at all.
 */
export async function startLanguage(): Promise<void> {
  try {
    await showLanguage(chosenLanguage());
  } catch {
    // English is loaded and stays on screen.
  }
}

export default i18next;
