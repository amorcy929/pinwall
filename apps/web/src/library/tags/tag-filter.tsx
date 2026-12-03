import { Tag } from 'lucide-react';
import { ToggleGroup as RadixToggleGroup } from 'radix-ui';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { normalizeTag } from '../../api/dto.ts';
import type { useTags } from '../../api/library.ts';
import { PHONE_QUERY, useMediaQuery } from '../../lib/media.ts';
import { Button, cn, EmptyState } from '../../ui/index.ts';

/** How many tags a wide screen shows before "Show all"; the chosen one always shows. */
const COLLAPSED = 12;

/** The value of the choice "All". No tag is a lone space, since tags are trimmed. */
const ALL = ' ';

/**
 * The tag the address filters by (`?tag=`), as it is stored, or null; and a
 * way to choose another or none. Each change is a new history entry, so Back
 * returns to the one before, and the page keeps its scroll position; choosing
 * what is chosen already changes nothing.
 */
export function useTagParam(): [string | null, (tag: string | null) => void] {
  const [params, setParams] = useSearchParams();
  const tag = normalizeTag(params.get('tag') ?? '') || null;
  const choose = useCallback(
    (next: string | null) => {
      if (next === tag) return;
      setParams(
        (current) => {
          const changed = new URLSearchParams(current);
          if (next === null) changed.delete('tag');
          else changed.set('tag', next);
          return changed;
        },
        { preventScrollReset: true },
      );
    },
    [tag, setParams],
  );
  return [tag, choose];
}

/**
 * The tags of what a page lists, each with how many artifacts carry it, the
 * most used first, after "All". Choosing one filters the page; choosing it
 * again, or All, clears the filter. One choice is on at a time, and the arrow
 * keys move between them. The chosen tag shows even when the counts do not
 * list it (no artifact has it). On a phone the row scrolls sideways inside
 * itself; a wider screen wraps it, showing the first twelve until asked for
 * the rest. Nothing shows while the counts load, nor when there are no tags
 * and none is chosen.
 */
export function TagFilter({
  query,
  selected,
  onSelect,
  className,
}: {
  query: ReturnType<typeof useTags>;
  selected: string | null;
  onSelect(tag: string | null): void;
  className?: string;
}) {
  const { t } = useTranslation();
  const phone = useMediaQuery(PHONE_QUERY);
  const [expanded, setExpanded] = useState(false);
  // Nothing until the counts are in, so the row does not grow under the pointer. Without them
  // (they failed), the chosen tag still shows, so the filter can be cleared.
  const tags = query.data?.items ?? (query.isError ? [] : undefined);
  if (tags === undefined) return null;
  const counted: { tag: string; artifact_count: number | null }[] = [...tags];
  if (selected !== null && !counted.some((item) => item.tag === selected)) {
    counted.unshift({ tag: selected, artifact_count: null });
  }
  if (counted.length === 0) return null;

  const collapsible = !phone && counted.length > COLLAPSED;
  const shown =
    collapsible && !expanded
      ? counted.filter((item, i) => i < COLLAPSED || item.tag === selected)
      : counted;

  return (
    <div className={cn('flex min-w-0 items-start gap-2', className)}>
      <Tag aria-hidden="true" className="mt-2 size-4 shrink-0 text-fg-muted max-md:hidden" />
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
        <RadixToggleGroup.Root
          type="single"
          aria-label={t('web.tags.filter')}
          value={selected ?? ALL}
          onValueChange={(next) => {
            // Radix reports '' when the chosen tag is pressed again: that clears it too.
            onSelect(next === '' || next === ALL ? null : next);
          }}
          className={cn(
            'flex min-w-0 gap-1.5 self-stretch py-0.5',
            // Edge to edge on a phone, so a chip cut off at the side says there are more.
            phone ? '-mx-4 overflow-x-auto px-4 [scrollbar-width:none]' : 'flex-wrap',
          )}
        >
          <Chip value={ALL} label={t('web.tags.all')} />
          {shown.map((item) => (
            <Chip
              key={item.tag}
              value={item.tag}
              label={item.tag}
              count={item.artifact_count}
              countLabel={
                item.artifact_count === null
                  ? undefined
                  : t('web.common.labelCount', { label: item.tag, count: item.artifact_count })
              }
            />
          ))}
        </RadixToggleGroup.Root>
        {collapsible ? (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2.5 text-fg-muted hover:text-fg"
            onClick={() => setExpanded((now) => !now)}
          >
            {expanded ? t('web.tags.showFewer') : t('web.tags.showAll', { count: counted.length })}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** One choice of the row: the tag, then its count when it has one. */
function Chip({
  value,
  label,
  count,
  countLabel,
}: {
  value: string;
  label: string;
  count?: number | null;
  countLabel?: string;
}) {
  return (
    <RadixToggleGroup.Item
      value={value}
      aria-label={countLabel}
      title={label}
      className="group inline-flex h-7 min-w-0 max-w-60 shrink-0 cursor-pointer select-none items-center gap-1.5 whitespace-nowrap rounded-full border border-border px-3 font-medium text-fg-muted text-sm transition-colors duration-(--duration-fast) hover:bg-surface-muted hover:text-fg aria-checked:border-transparent aria-checked:bg-selected aria-checked:text-fg"
    >
      <span className="min-w-0 truncate">{label}</span>
      {count == null ? null : (
        <span className="text-fg-muted text-xs tabular-nums group-aria-checked:text-fg">
          {count}
        </span>
      )}
    </RadixToggleGroup.Item>
  );
}

/** What a list filtered by `tag` shows when nothing carries it: the way back to everything. */
export function TagEmptyState({ tag, onClear }: { tag: string; onClear(): void }) {
  const { t } = useTranslation();
  return (
    <EmptyState
      icon={<Tag />}
      title={t('web.tags.emptyTitle', { tag })}
      description={t('web.tags.emptyBody')}
      action={
        <Button variant="secondary" onClick={onClear}>
          {t('web.tags.clear')}
        </Button>
      }
    />
  );
}
