import i18n from '../i18n.ts';

/** One language's formatters. Building an Intl formatter is not free, so each is made once. */
interface Formatters {
  count: Intl.NumberFormat;
  byteCount: Intl.NumberFormat;
  byteUnits: Intl.NumberFormat[];
  relative: Intl.RelativeTimeFormat;
  mediumDate: Intl.DateTimeFormat;
  list: Intl.ListFormat;
}

const BYTE_UNITS = ['kilobyte', 'megabyte', 'gigabyte', 'terabyte'];

function makeFormatters(language: string): Formatters {
  return {
    count: new Intl.NumberFormat(language),
    byteCount: new Intl.NumberFormat(language, {
      style: 'unit',
      unit: 'byte',
      unitDisplay: 'long',
    }),
    byteUnits: BYTE_UNITS.map(
      (unit) =>
        new Intl.NumberFormat(language, {
          style: 'unit',
          unit,
          unitDisplay: 'short',
          maximumFractionDigits: 1,
        }),
    ),
    relative: new Intl.RelativeTimeFormat(language, { numeric: 'auto' }),
    mediumDate: new Intl.DateTimeFormat(language, { dateStyle: 'medium' }),
    list: new Intl.ListFormat(language, { style: 'short', type: 'unit' }),
  };
}

const byLanguage = new Map<string, Formatters>();

/**
 * The formatters of the language on screen, not the browser's: dates and numbers read the way
 * the text around them does, and someone who picks English sees English dates.
 */
function formatters(): Formatters {
  const language = i18n.language;
  let made = byLanguage.get(language);
  if (!made) {
    made = makeFormatters(language);
    byLanguage.set(language, made);
  }
  return made;
}

/** A count, grouped the language's way: `1,000` in English, `1.000` in German. */
export function formatNumber(n: number): string {
  return formatters().count.format(n);
}

/**
 * A size in decimal units, the way the server's limits are set:
 * `999 bytes`, `1.5 MB`, `95 MB`. A value that would round to 1000 moves up a unit.
 */
export function formatBytes(n: number): string {
  const { byteCount, byteUnits } = formatters();
  let value = n;
  let unit = -1;
  while (unit < byteUnits.length - 1 && Math.round(value * 10) / 10 >= 1000) {
    value /= 1000;
    unit += 1;
  }
  const format = byteUnits[unit];
  return format ? format.format(value) : byteCount.format(n);
}

const MINUTE = 60_000;
const DAY = 86_400_000;
const YEAR = 365.2425 * DAY;

/** Each unit, its length, and the count from which the next unit up reads better. */
const RELATIVE_STEPS: ReadonlyArray<[Intl.RelativeTimeFormatUnit, number, number]> = [
  ['minute', MINUTE, 60],
  ['hour', 60 * MINUTE, 24],
  ['day', DAY, 7],
  ['week', 7 * DAY, 5],
  ['month', YEAR / 12, 12],
];

/**
 * `ms` relative to `now`, rounded to the nearest unit: "now" within half a
 * minute either way (clocks differ a little), then "5 minutes ago",
 * "yesterday", "3 months ago", "2 years ago".
 */
export function formatRelativeTime(ms: number, now: number = Date.now()): string {
  const { relative } = formatters();
  const diff = ms - now;
  if (Math.round(diff / MINUTE) === 0) return relative.format(0, 'second');
  for (const [unit, length, limit] of RELATIVE_STEPS) {
    const amount = Math.round(diff / length);
    if (Math.abs(amount) < limit) return relative.format(amount, unit);
  }
  return relative.format(Math.round(diff / YEAR), 'year');
}

/** A calendar date in the viewer's time zone, such as "Nov 10, 2026". */
export function formatDate(ms: number): string {
  return formatters().mediumDate.format(ms);
}

/** Items one after another, the language's way and without "and": `ux, beta, đồ án` in English. */
export function formatList(items: readonly string[]): string {
  return formatters().list.format(items);
}
