import { join } from 'node:path';
import { expect, test } from 'vitest';
import {
  CATALOG_DIR,
  type CatalogReport,
  checkCatalog,
  checkCatalogs,
  compareTokens,
  summarize,
  tokensOf,
  wellNested,
} from '../src/check-i18n.ts';
import { makeRoot, write } from './helpers.ts';

/** English as the web app has it, in small: strings, a plural, a nested string, tags, a format. */
const ENGLISH = {
  'app.name': 'Pinwall',
  'web.greeting': 'Hello {{name}}',
  'web.run': 'Run <code>pnpm i18n:check</code> before you send it.',
  'web.files_one': 'One file in {{folder}}',
  'web.files_other': '{{count}} files in {{folder}}',
  'web.see': 'See $t(web.greeting).',
  'web.saved': 'Saved {{when, datetime}}.',
  'mcp.only': 'Only agents read this.',
  'mcp.minutes_one': '{{count}} minute',
  'mcp.minutes_other': '{{count}} minutes',
};

const check = (file: string, catalog: object | string) =>
  checkCatalog(file, typeof catalog === 'string' ? catalog : JSON.stringify(catalog), ENGLISH);

test('tokens: placeholders with their format, nested strings and tags', () => {
  const tokens = tokensOf(
    '{{ name }}, {{- raw}} {{when, datetime( dateStyle: short )}} $t(web.x) <b>x</b><br/>',
  );
  expect([...tokens.placeholders]).toEqual([
    '{{name}}',
    '{{raw}}',
    '{{when, datetime(dateStyle:short)}}',
  ]);
  expect([...tokens.nested]).toEqual(['$t(web.x)']);
  expect(tokens.tags).toEqual(['<b>', '</b>', '<br/>']);
  expect(wellNested(['<a>', '<b>', '</b>', '</a>', '<br/>'])).toBe(true);
  expect(wellNested(['<a>', '<b>', '</a>', '</b>'])).toBe(false);
  expect(wellNested(['<a>'])).toBe(false);
});

test('a translation that keeps every placeholder passes, and what it lacks is listed', () => {
  const report = check('zh-CN.json', {
    'web.greeting': '你好，{{name}}',
    'web.files_other': '{{folder}} 中有 {{count}} 个文件',
    'web.run': '发送前运行 <code>pnpm i18n:check</code>。',
    'web.saved': '',
  });
  expect(report.problems).toEqual([]);
  // Chinese has one plural form, so it needs no _one. An empty string is not translated yet.
  expect(report.missing).toEqual(['app.name', 'web.see', 'web.saved']);
  expect(report.total).toBe(6);
});

test('a file that is not one JSON object of strings fails', () => {
  expect(check('zh-CN.json', '{"web.greeting": "你好",}').problems).toEqual([
    expect.stringMatching(/^not valid JSON: /),
  ]);
  expect(check('zh-CN.json', '["web.greeting"]').problems).toEqual([
    'must be one JSON object of keys and their strings',
  ]);
  expect(check('zh-CN.json', { 'web.greeting': { text: '你好' }, 'web.see': 3 }).problems).toEqual([
    'web.greeting: must be a string, not {"text":"你好"}',
    'web.see: must be a string, not 3',
  ]);
  expect(
    check('zh-CN.json', '{"web.see": "见 $t(web.greeting)", "web.see": "见"}').problems,
  ).toEqual([
    'web.see: written twice; only the last one counts',
    'web.see: lacks $t(web.greeting) of the English string',
  ]);
});

test('the file is named by a canonical BCP 47 tag of a known language', () => {
  expect(check('zh-cn.json', {}).problems).toEqual([
    'write the tag as zh-CN: name the file zh-CN.json',
  ]);
  expect(check('chinese_simplified.json', {}).problems).toEqual([
    '"chinese_simplified" is not a BCP 47 language tag; name the file like zh-CN.json',
  ]);
  expect(check('klingonx.json', {}).problems).toEqual([
    '"klingonx" is not a language browsers know',
  ]);
});

test('keys English lacks, server strings and plural forms the language lacks fail', () => {
  const report = check('zh-CN.json', {
    'web.greting': '你好',
    'mcp.only': '只有代理读这个。',
    'mcp.minutes_other': '{{count}} 分钟',
    'web.files_one': '{{folder}} 中有一个文件',
  });
  expect(report.problems).toEqual([
    'web.greting: not in the English catalog',
    'mcp.only: only the server shows this string, and it stays English',
    'mcp.minutes_other: only the server shows this string, and it stays English',
    'web.files_one: zh-CN has no "one" plural form; its forms are _other',
  ]);
});

test("a plural has the language's own forms, which may show the count where English does not", () => {
  const report = check('ru.json', {
    // Russian "one" also says 21 and 31, so it shows the count.
    'web.files_one': '{{count}} файл в {{folder}}',
    'web.files_few': '{{count}} файла в {{folder}}',
    'web.files_many': '{{count}} файлов в {{folder}}',
    'web.files_other': '{{count}} файла в {{folder}}',
    // i18next looks up _zero for a count of 0 in any language.
    'web.files_zero': 'В {{folder}} нет файлов',
  });
  expect(report.problems).toEqual([]);
  expect(report.missing).not.toContain('web.files_few');
  expect(report.total).toBe(9);

  // Every form must keep what all English forms have.
  expect(check('ru.json', { 'web.files_few': '{{count}} файла' }).problems).toEqual([
    'web.files_few: lacks {{folder}} of the English string',
  ]);
});

test('placeholders, nested strings and tags must match the English string', () => {
  const report = check('de.json', {
    'web.greeting': 'Hallo {{nmae}}',
    'web.saved': 'Gespeichert {{when}}.',
    'web.see': 'Siehe $t(web.greetings).',
    'web.run': 'Führe <code>pnpm i18n:check aus, bevor du es sendest.',
    'app.name': 'Pinwall <b>',
  });
  expect(report.problems).toEqual([
    'web.greeting: lacks {{name}} of the English string',
    'web.greeting: has {{nmae}}, which the English string does not',
    'web.saved: lacks {{when, datetime}} of the English string',
    'web.saved: has {{when}}, which the English string does not',
    'web.see: lacks $t(web.greeting) of the English string',
    'web.see: has $t(web.greetings), which the English string does not',
    'web.run: has the tags <code> where the English string has <code></code>',
    'app.name: has the tags <b> where the English string has (none)',
  ]);

  // Tags may move, but stay closed in order.
  expect(compareTokens('<b>x</b> <code>y</code>', ['<code>y</code> <b>x</b>'], false)).toEqual([]);
  expect(compareTokens('<code>y<b></code></b>', ['<code>y</code> <b>x</b>'], false)).toEqual([
    'closes its tags out of order: <code><b></code></b>',
  ]);
});

test('the output lists what is missing with a count, and the problems', () => {
  const reports: CatalogReport[] = [
    {
      file: 'zh-CN.json',
      problems: ['web.greeting: lacks {{name}} of the English string'],
      missing: ['web.see', 'web.saved'],
      total: 1200,
    },
  ];
  expect(summarize(reports)).toEqual({
    failed: true,
    text: [
      'zh-CN.json: 1,198 of 1,200 strings translated',
      '  2 missing, shown in English until translated:',
      '    web.see',
      '    web.saved',
      '  1 problem:',
      '    web.greeting: lacks {{name}} of the English string',
      '',
      'Translations check failed: 1 problem in 1 of 1 translation.',
    ].join('\n'),
  });
  expect(summarize([]).failed).toBe(false);
});

test('every catalog beside en.json in a folder is checked', async () => {
  const root = await makeRoot();
  await write(join(root, 'en.json'), ENGLISH);
  await write(join(root, 'de.json'), { 'web.greeting': 'Hallo {{name}}' });
  await write(join(root, 'zh-CN.json'), { 'web.greeting': '你好' });
  await write(join(root, 'notes.txt'), 'not a catalog');
  const reports = checkCatalogs(root);
  expect(reports.map((report) => [report.file, report.problems.length])).toEqual([
    ['de.json', 0],
    ['zh-CN.json', 1],
  ]);
});

test("the repository's translations pass", () => {
  const { text, failed } = summarize(checkCatalogs(CATALOG_DIR));
  expect(failed, text).toBe(false);
});
