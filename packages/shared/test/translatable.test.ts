import { expect, test } from 'vitest';
import en from '../src/i18n/en.json';
import { isTranslatable, pluralBase, WEB_SHARED_KEYS } from '../src/i18n/translatable.ts';

test('the keys under web. and the shared keys are translatable, the server-only ones are not', () => {
  expect(isTranslatable('web.profile.title')).toBe(true);
  expect(isTranslatable('app.name')).toBe(true);
  expect(isTranslatable('auth.passwordTooShort')).toBe(true);
  expect(isTranslatable('mcp.tool.publish')).toBe(false);
  expect(isTranslatable('error.notFound.title')).toBe(false);
  // A prefix alone is not enough outside web.: auth.wrongPassword is the API's.
  expect(isTranslatable('auth.wrongPassword')).toBe(false);
});

test('a plural form is translatable when its base key is', () => {
  expect(pluralBase('web.upload.files_one')).toBe('web.upload.files');
  expect(pluralBase('web.place_ordinal_few')).toBe('web.place');
  expect(pluralBase('web.someone')).toBe('web.someone');
  expect(isTranslatable('web.upload.files_few')).toBe(true);
});

test('every shared key is in the English catalog', () => {
  const missing = [...WEB_SHARED_KEYS].filter((key) => !Object.hasOwn(en, key));
  expect(missing).toEqual([]);
});
