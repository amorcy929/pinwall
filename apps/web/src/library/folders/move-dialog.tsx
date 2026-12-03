import { CircleAlert, Folder as FolderIcon, FolderUp } from 'lucide-react';
import { type FormEvent, type ReactNode, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errorMessage } from '../../api/client.ts';
import type { ArtifactSummary } from '../../api/dto.ts';
import { useFolders, useMoveToFolder, useProject } from '../../api/library.ts';
import { Button, cn, Dialog, ErrorState, LoadingRegion, Skeleton, toast } from '../../ui/index.ts';

/** The value of the choice "Top of the project". */
const TOP = '';

/** One choice of the list: a radio and its label, the whole row clickable. */
function Choice({
  name,
  value,
  checked,
  onChange,
  icon,
  children,
}: {
  name: string;
  value: string;
  checked: boolean;
  onChange(value: string): void;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <label
      className={cn(
        'flex min-w-0 cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-base text-fg hover:bg-surface-muted',
        checked && 'bg-selected hover:bg-selected',
      )}
    >
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        onChange={() => onChange(value)}
        className="size-4 shrink-0 accent-accent"
      />
      <span aria-hidden="true" className="shrink-0 text-fg-muted [&>svg]:size-4">
        {icon}
      </span>
      <span className="min-w-0 truncate">{children}</span>
    </label>
  );
}

/**
 * Where `artifact` sits in its project: one of the project's folders, or the
 * top of the project. Each opening starts from where it is; choosing where it
 * is already and moving closes the dialog without a request. A toast says
 * where it went.
 */
export function MoveToFolderDialog({
  artifact,
  open,
  onOpenChange,
}: {
  artifact: ArtifactSummary;
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const { t } = useTranslation();
  const formId = useId();
  const groupName = useId();
  const project = useProject(artifact.project_id);
  const folders = useFolders(artifact.project_id, { enabled: open });
  const move = useMoveToFolder(artifact);
  const current = artifact.folder?.id ?? TOP;
  const [choice, setChoice] = useState(current);
  const [error, setError] = useState<string | null>(null);

  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setChoice(current);
      setError(null);
    }
  }

  const projectName = project.data?.name ?? '';
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (move.isPending) return;
    if (choice === current) {
      onOpenChange(false);
      return;
    }
    setError(null);
    move.mutate(choice === TOP ? null : choice, {
      onSuccess: (moved) => {
        onOpenChange(false);
        toast.success(
          moved.folder
            ? t('web.move.moved', { folder: moved.folder.name })
            : t('web.move.movedTop', { project: projectName }),
        );
      },
      onError: (caught) => setError(errorMessage(caught, t)),
    });
  };

  let body: ReactNode;
  if (folders.data === undefined) {
    body = folders.isError ? (
      <ErrorState message={errorMessage(folders.error, t)} onRetry={() => void folders.refetch()} />
    ) : (
      <LoadingRegion label={t('web.folder.loading')}>
        <div className="flex flex-col gap-2">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      </LoadingRegion>
    );
  } else {
    const items = folders.data.items;
    body = (
      <form id={formId} noValidate onSubmit={submit} className="flex flex-col gap-3">
        <fieldset className="flex min-w-0 flex-col">
          <legend className="sr-only">{t('web.move.choices')}</legend>
          <div className="-mx-1 flex max-h-72 flex-col gap-0.5 overflow-y-auto px-1">
            <Choice
              name={groupName}
              value={TOP}
              checked={choice === TOP}
              onChange={setChoice}
              icon={<FolderUp />}
            >
              {t('web.move.top')}
            </Choice>
            {items.map((folder) => (
              <Choice
                key={folder.id}
                name={groupName}
                value={folder.id}
                checked={choice === folder.id}
                onChange={setChoice}
                icon={<FolderIcon />}
              >
                {folder.name}
              </Choice>
            ))}
          </div>
        </fieldset>
        {items.length === 0 ? (
          <p className="text-fg-muted text-sm">{t('web.move.noFolders')}</p>
        ) : null}
        {error ? (
          <p
            role="alert"
            className="flex items-start gap-2 rounded-md bg-danger-soft px-3 py-2 text-danger text-sm"
          >
            <CircleAlert aria-hidden="true" className="mt-px size-4 shrink-0" />
            <span>{error}</span>
          </p>
        ) : null}
      </form>
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('web.move.title')}
      description={
        projectName === ''
          ? undefined
          : t('web.move.description', { name: artifact.name, project: projectName })
      }
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {t('web.common.cancel')}
          </Button>
          <Button
            type="submit"
            form={formId}
            loading={move.isPending}
            disabled={folders.data === undefined}
          >
            {t('web.move.submit')}
          </Button>
        </>
      }
    >
      {body}
    </Dialog>
  );
}
