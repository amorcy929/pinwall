import { Tag } from 'lucide-react';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { ArtifactSummary } from '../../api/dto.ts';
import { TAG_CHIP_CLASS } from '../../library/tags/tag-chips.tsx';
import {
  Button,
  type ButtonProps,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
} from '../../ui/index.ts';

/**
 * The tag icon with the count after it. The count is part of the name, so the
 * name holds every word the button shows (WCAG 2.5.3). Props go to the button,
 * so it can be a popover's trigger.
 */
function TagsButton({
  count,
  tooltip,
  ...props
}: ButtonProps & { count: number; tooltip: string }) {
  const { t } = useTranslation();
  return (
    <Tooltip side="bottom" content={tooltip}>
      <Button
        variant="ghost"
        size="sm"
        aria-label={count === 0 ? t('web.tags.add') : t('web.tags.count', { count })}
        aria-haspopup="dialog"
        leadingIcon={<Tag />}
        className="gap-1.5 px-2.5 text-fg-muted hover:text-fg"
        {...props}
      >
        {count === 0 ? null : (
          <span aria-hidden="true" className="tabular-nums">
            {count}
          </span>
        )}
      </Button>
    </Tooltip>
  );
}

/**
 * An artifact's tags on the review screen, beside its version: a tag icon and
 * how many. Who may change the artifact opens the tag editor with it, even
 * before there is any tag; anyone else gets the tags in a small panel, and
 * nothing at all when there are none.
 */
export function TagsControl({
  artifact,
  editable,
  onEdit,
}: {
  artifact: ArtifactSummary;
  editable: boolean;
  onEdit(): void;
}) {
  const { t } = useTranslation();
  const headingId = useId();
  const count = artifact.tags.length;
  if (editable) {
    return <TagsButton count={count} tooltip={t('web.tags.editTitle')} onClick={onEdit} />;
  }
  if (count === 0) return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <TagsButton count={count} tooltip={t('web.tags.title')} />
      </PopoverTrigger>
      <PopoverContent className="w-64" aria-labelledby={headingId}>
        <p id={headingId} className="font-medium text-fg text-sm">
          {t('web.tags.title')}
        </p>
        <ul className="mt-2 flex flex-wrap gap-1">
          {artifact.tags.map((tag) => (
            <li key={tag} title={tag} className={TAG_CHIP_CLASS}>
              {tag}
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
