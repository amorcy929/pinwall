/*
 * The translation check. A translation of the web app is a catalog beside en.json in
 * packages/shared/src/i18n, named by its BCP 47 tag, such as zh-CN.json. This checks each one
 * against English, the way the web app reads it:
 *
 *   tsx src/check-i18n.ts
 *
 * Each of these is a problem, and any problem fails the check (exit code 1):
 * - the file is not one JSON object, has a key twice, or is not named by a canonical BCP 47 tag
 *   of a language browsers know;
 * - a value is not a string;
 * - a key is not in English, is a string only the server shows (it stays English), or is a plural
 *   form the language does not have, as Intl.PluralRules says: Chinese has `_other` alone;
 * - a string's placeholders ({{name}}, with any format), nested strings ($t(key)) or tags
 *   (<code>…</code>, which the app replaces with elements) differ from the English string's.
 *
 * A string the translation does not have yet, or leaves empty, is no problem: the app shows it in
 * English. The check lists those, with a count, so a translator sees what is left.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isTranslatable, PLURAL_CATEGORIES } from '../../packages/shared/src/i18n/translatable.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
export const CATALOG_DIR = join(ROOT, 'packages/shared/src/i18n');
const SOURCE = 'en';

/** What a string must keep of its English original for the app to fill it in. */
export interface Tokens {
  /** Its `{{name}}` placeholders, written plainly: `{{count}}`, `{{when, datetime}}`. */
  placeholders: Set<string>;
  /** The strings it nests with i18next's `$t(key)`, as `$t(key)`. */
  nested: Set<string>;
  /** Its tags in order, written plainly: `<code>`, `</code>`, `<br/>`. */
  tags: string[];
}

const PLACEHOLDER = /\{\{\s*-?\s*([^,}]+?)\s*(?:,([^}]*))?\}\}/g;
const NESTED = /\$t\(\s*([^,)\s]+)/g;
const TAG = /<(\/?)([A-Za-z0-9][\w.-]*)\s*(\/?)>/g;

/** The placeholders, nested strings and tags of `text`. */
export function tokensOf(text: string): Tokens {
  return {
    placeholders: new Set(
      [...text.matchAll(PLACEHOLDER)].map(([, name, format]) => {
        const spec = format?.replace(/\s+/g, '');
        return spec ? `{{${name}, ${spec}}}` : `{{${name}}}`;
      }),
    ),
    nested: new Set([...text.matchAll(NESTED)].map(([, key]) => `$t(${key})`)),
    tags: [...text.matchAll(TAG)].map(([, close, name, self]) =>
      close ? `</${name}>` : self ? `<${name}/>` : `<${name}>`,
    ),
  };
}

/** Whether every tag of `tags` is closed, and closed in order, as `<a><b></b></a>`. */
export function wellNested(tags: readonly string[]): boolean {
  const open: string[] = [];
  for (const tag of tags) {
    if (tag.endsWith('/>')) continue;
    if (!tag.startsWith('</')) open.push(tag);
    else if (open.pop() !== `<${tag.slice(2)}`) return false;
  }
  return open.length === 0;
}

const sorted = (tags: readonly string[]) => [...tags].sort().join('');

/**
 * What differs between `text` and the English strings it translates, `english`: one string, or
 * every form of a plural. A plural form must keep what all English forms have and may use
 * what any of them does, and `{{count}}`: in Russian the `one` form also says 21, so it shows the
 * count where English "One file" does not.
 */
export function compareTokens(text: string, english: readonly string[], plural: boolean): string[] {
  const own = tokensOf(text);
  const theirs = english.map(tokensOf);
  const differences: string[] = [];

  for (const kind of ['placeholders', 'nested'] as const) {
    const sets = theirs.map((tokens) => tokens[kind]);
    const allowed = new Set(sets.flatMap((set) => [...set]));
    if (plural && kind === 'placeholders') allowed.add('{{count}}');
    const required = [...allowed].filter((token) => sets.every((set) => set.has(token)));
    const lacking = required.filter((token) => !own[kind].has(token));
    const unknown = [...own[kind]].filter((token) => !allowed.has(token));
    if (lacking.length > 0) differences.push(`lacks ${lacking.join(' ')} of the English string`);
    if (unknown.length > 0) {
      differences.push(`has ${unknown.join(' ')}, which the English string does not`);
    }
  }

  if (!theirs.some((tokens) => sorted(tokens.tags) === sorted(own.tags))) {
    const expected = theirs[theirs.length - 1]?.tags ?? [];
    differences.push(
      `has the tags ${own.tags.join('') || '(none)'} where the English string has ${expected.join('') || '(none)'}`,
    );
  } else if (theirs.every((tokens) => wellNested(tokens.tags)) && !wellNested(own.tags)) {
    differences.push(`closes its tags out of order: ${own.tags.join('')}`);
  }
  return differences;
}

/** A plural of English: its forms, by plural category. */
interface Plural {
  type: Intl.PluralRuleType;
  forms: Map<Intl.LDMLPluralRule, string>;
}

const PLURAL_KEY = new RegExp(`^(.+?)(_ordinal)?_(${PLURAL_CATEGORIES.join('|')})$`);

/**
 * The translatable strings of English: single strings, and plurals by base key (`web.files` for
 * `web.files_one` and `web.files_other`; `web.place_ordinal` for ordinal forms). A key is a plural
 * form only when English also has the `_other` form beside it.
 */
function englishModel(english: Readonly<Record<string, string>>) {
  const singles = new Map<string, string>();
  const plurals = new Map<string, Plural>();
  for (const [key, text] of Object.entries(english)) {
    if (!isTranslatable(key)) continue;
    const match = PLURAL_KEY.exec(key);
    const [, base = '', ordinal = '', category] = match ?? [];
    const stem = `${base}${ordinal}`;
    if (!match || !Object.hasOwn(english, `${stem}_other`)) {
      singles.set(key, text);
      continue;
    }
    const plural = plurals.get(stem) ?? {
      type: ordinal ? 'ordinal' : 'cardinal',
      forms: new Map(),
    };
    plural.forms.set(category as Intl.LDMLPluralRule, text);
    plurals.set(stem, plural);
  }
  return { singles, plurals };
}

/** What the check found in one translation. */
export interface CatalogReport {
  file: string;
  /** Each problem, as `key: what is wrong`, or about the file as a whole. */
  problems: string[];
  /** The strings the translation does not have yet, or leaves empty: they show in English. */
  missing: string[];
  /** How many strings the language has in all: English's, with the language's own plural forms. */
  total: number;
}

/** Why `tag` cannot name a translation, or null when it can. */
function badTag(tag: string): string | null {
  let canonical: string | undefined;
  try {
    canonical = Intl.getCanonicalLocales(tag)[0];
  } catch {
    return `"${tag}" is not a BCP 47 language tag; name the file like zh-CN.json`;
  }
  if (canonical !== tag) return `write the tag as ${canonical}: name the file ${canonical}.json`;
  const named = new Intl.DisplayNames([SOURCE], { type: 'language', fallback: 'none' }).of(tag);
  if (named === undefined) return `"${tag}" is not a language browsers know`;
  return null;
}

/** The keys of a JSON object's text, in order, repeated ones too (JSON.parse keeps the last). */
function keysAsWritten(text: string): string[] {
  return [...text.matchAll(/"((?:[^"\\]|\\.)*)"\s*:/g)].map(([literal]) =>
    JSON.parse(literal.slice(0, literal.lastIndexOf('"') + 1)),
  );
}

/** Checks the translation `text` of the file `file` against `english`. */
export function checkCatalog(
  file: string,
  text: string,
  english: Readonly<Record<string, string>>,
): CatalogReport {
  const report: CatalogReport = { file, problems: [], missing: [], total: 0 };
  const tag = file.replace(/\.json$/, '');
  const tagProblem = badTag(tag);
  if (tagProblem) {
    report.problems.push(tagProblem);
    return report;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    report.problems.push(`not valid JSON: ${(error as Error).message}`);
    return report;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    report.problems.push('must be one JSON object of keys and their strings');
    return report;
  }
  const catalog = parsed as Record<string, unknown>;

  const seen = new Set<string>();
  for (const key of keysAsWritten(text)) {
    if (seen.has(key)) report.problems.push(`${key}: written twice; only the last one counts`);
    seen.add(key);
  }

  // Each key the language has, with the English strings it translates.
  const { singles, plurals } = englishModel(english);
  const expected = new Map<string, { english: string[]; plural: boolean }>();
  for (const [key, string] of singles) expected.set(key, { english: [string], plural: false });
  /** i18next looks up `_zero` for a count of 0 in every language. */
  const optional = new Map<string, { english: string[]; plural: boolean }>();
  for (const [stem, plural] of plurals) {
    const forms = { english: [...plural.forms.values()], plural: true };
    const categories = new Intl.PluralRules(tag, { type: plural.type }).resolvedOptions()
      .pluralCategories;
    for (const category of categories) expected.set(`${stem}_${category}`, forms);
    if (plural.type === 'cardinal' && !categories.includes('zero')) {
      optional.set(`${stem}_zero`, forms);
    }
  }

  for (const [key, value] of Object.entries(catalog)) {
    if (typeof value !== 'string') {
      report.problems.push(`${key}: must be a string, not ${JSON.stringify(value)}`);
      continue;
    }
    const target = expected.get(key) ?? optional.get(key);
    if (target) {
      if (value.trim() === '') continue;
      for (const difference of compareTokens(value, target.english, target.plural)) {
        report.problems.push(`${key}: ${difference}`);
      }
    } else {
      report.problems.push(
        wrongPlural(key, tag, plurals) ??
          (Object.hasOwn(english, key)
            ? `${key}: only the server shows this string, and it stays English`
            : `${key}: not in the English catalog`),
      );
    }
  }

  for (const key of expected.keys()) {
    const value = catalog[key];
    if (typeof value !== 'string' || value.trim() === '') report.missing.push(key);
  }
  report.total = expected.size;
  return report;
}

/** The problem with `key` when it is a plural form `tag` does not use; else null. */
function wrongPlural(
  key: string,
  tag: string,
  plurals: ReadonlyMap<string, Plural>,
): string | null {
  const [, base = '', ordinal = '', category] = PLURAL_KEY.exec(key) ?? [];
  const plural = plurals.get(`${base}${ordinal}`);
  if (!plural) return null;
  const forms = new Intl.PluralRules(tag, { type: plural.type }).resolvedOptions().pluralCategories;
  return `${key}: ${tag} has no "${category}" plural form; its forms are ${forms.map((form) => `_${form}`).join(', ')}`;
}

/** Checks every translation in `dir` against its en.json, by file name. */
export function checkCatalogs(dir: string = CATALOG_DIR): CatalogReport[] {
  const english = JSON.parse(readFileSync(join(dir, `${SOURCE}.json`), 'utf8'));
  return readdirSync(dir)
    .filter((file) => file.endsWith('.json') && file !== `${SOURCE}.json`)
    .sort()
    .map((file) => checkCatalog(file, readFileSync(join(dir, file), 'utf8'), english));
}

const count = (n: number) => n.toLocaleString('en');
const plural = (n: number, noun: string) => `${count(n)} ${noun}${n === 1 ? '' : 's'}`;

/** The check's output for `reports`, and whether it fails. */
export function summarize(reports: readonly CatalogReport[]): { text: string; failed: boolean } {
  if (reports.length === 0) {
    return { text: 'No translations yet: en.json is the only catalog.', failed: false };
  }
  const lines: string[] = [];
  for (const report of reports) {
    if (report.total > 0) {
      const done = report.total - report.missing.length;
      lines.push(`${report.file}: ${count(done)} of ${count(report.total)} strings translated`);
    } else lines.push(`${report.file}:`);
    if (report.missing.length > 0) {
      lines.push(`  ${count(report.missing.length)} missing, shown in English until translated:`);
      for (const key of report.missing) lines.push(`    ${key}`);
    }
    if (report.problems.length > 0) {
      lines.push(`  ${plural(report.problems.length, 'problem')}:`);
      for (const problem of report.problems) lines.push(`    ${problem}`);
    }
  }
  const problems = reports.reduce((sum, report) => sum + report.problems.length, 0);
  const failing = reports.filter((report) => report.problems.length > 0).length;
  const translations = plural(reports.length, 'translation');
  lines.push(
    '',
    problems === 0
      ? `Translations check passed: ${translations}, no problems.`
      : `Translations check failed: ${plural(problems, 'problem')} in ${count(failing)} of ${translations}.`,
  );
  return { text: lines.join('\n'), failed: problems > 0 };
}

function main(): number {
  const { text, failed } = summarize(checkCatalogs());
  if (failed) console.error(text);
  else console.log(text);
  return failed ? 1 : 0;
}

if (import.meta.main) process.exit(main());
