import { useTranslation } from 'react-i18next';
import { formatList } from '../../lib/format.ts';
import { cn } from '../../ui/index.ts';

/** How many of an artifact's tags a card or a row shows; "+N" stands for the rest. */
const SHOWN = 3;

/** The look of one tag, on cards, rows and the review page: a small neutral chip. */
export const TAG_CHIP_CLASS =
  'inline-block h-5 min-w-0 max-w-full truncate rounded-sm bg-surface-muted px-1.5 font-medium text-fg-muted text-xs leading-5';

/**
 * An artifact's tags on a card or a list row: the first three as chips, then
 * "+N" for the rest, wrapping rather than cutting a short tag; only a tag
 * longer than the line is cut. Text, not controls, since the card is a single
 * link. A screen reader hears every tag, after the rest of the card; a pointer
 * finds them all in the title.
 */
export function TagChips({ tags, className }: { tags: readonly string[]; className?: string }) {
  const { t } = useTranslation();
  if (tags.length === 0) return null;
  const all = formatList(tags);
  const rest = tags.length - SHOWN;
  return (
    <span title={all} className={cn('flex min-w-0 flex-wrap items-center gap-1', className)}>
      <span className="sr-only">{t('web.tags.list', { tags: all })}</span>
      {tags.slice(0, SHOWN).map((tag) => (
        <span key={tag} aria-hidden="true" className={cn(TAG_CHIP_CLASS, 'max-w-40')}>
          {tag}
        </span>
      ))}
      {rest > 0 ? (
        <span aria-hidden="true" className="shrink-0 text-fg-muted text-xs tabular-nums">
          {t('web.tags.more', { count: rest })}
        </span>
      ) : null}
    </span>
  );
}
