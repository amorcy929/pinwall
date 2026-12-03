/*
 * Which strings of the English catalog (en.json) a translation holds. en.json has every string
 * Pinwall writes, but only the web app shows them in the reader's language. The server's own text
 * (API errors, MCP tools, the OAuth consent and content pages, the CLI) stays English, so a
 * translation of it would never be seen. The web app renders the keys under `web.` and the few
 * below, which it shares with the server.
 *
 * The web app keeps only these keys of a translation it loads, `pnpm i18n:check` refuses any
 * other, and a test of the web app fails when its code names a key outside them, so a string the
 * app starts to render cannot be left out of translations unnoticed.
 */

/** The prefix of the keys that only the web app renders. */
export const WEB_KEY_PREFIX = 'web.';

/** The keys outside `web.` that the web app renders: strings it shares with the server. */
export const WEB_SHARED_KEYS: ReadonlySet<string> = new Set([
  'app.name',
  'auth.adminOnly',
  'auth.ownRole',
  'auth.ownerRole',
  'auth.passkeysUnavailable',
  'auth.passwordTooLong',
  'auth.passwordTooShort',
  'auth.setup.needCredential',
  'auth.setup.required',
  'moderation.lookup.badUrl',
  'pages.reportAbuse',
  'share.expired.title',
  'share.gone.title',
  'share.notFound.title',
  'share.passwordTooShort',
  'spaces.exposure.rawLink',
  'spaces.exposure.shareLink',
  'spaces.role.createShareLink',
]);

/**
 * The plural categories of Intl.PluralRules, which i18next adds to a key as a suffix (`_one`,
 * `_other`, and `_ordinal_one` for ordinals) to pick a string by count.
 */
export const PLURAL_CATEGORIES: readonly Intl.LDMLPluralRule[] = [
  'zero',
  'one',
  'two',
  'few',
  'many',
  'other',
];

const PLURAL_SUFFIX = new RegExp(`(_ordinal)?_(${PLURAL_CATEGORIES.join('|')})$`);

/** `key` without a plural suffix: `web.files` for `web.files_one`; any other key as it is. */
export function pluralBase(key: string): string {
  return key.replace(PLURAL_SUFFIX, '');
}

/** Whether the web app renders `key`, a key of en.json or one of its plural forms. */
export function isTranslatable(key: string): boolean {
  return key.startsWith(WEB_KEY_PREFIX) || WEB_SHARED_KEYS.has(pluralBase(key));
}
