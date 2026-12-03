import { useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { type FormEvent, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errorMessage, isApiError } from '../../api/client.ts';
import { type Folder, FolderName, type Project } from '../../api/dto.ts';
import {
  deleteFolder,
  refreshAfterFolderDelete,
  useCreateFolder,
  useRenameFolder,
} from '../../api/library.ts';
import { useGoTo } from '../../lib/navigation.ts';
import { Button, ConfirmDialog, Dialog, Field, Input, toast } from '../../ui/index.ts';

const MAX_NAME = 100;

/** Why `name` cannot name a folder, or null when it can; the server checks it again. */
function nameProblem(t: TFunction, name: string): string | null {
  if (name.trim() === '') return t('web.folder.nameRequired');
  if (name.includes('/')) return t('web.folder.nameSlash');
  return FolderName.safeParse(name).success ? null : t('web.folder.nameRequired');
}

/** The server's refusal, as the field shows it: a name the project has already is the name's fault. */
function refusal(t: TFunction, error: unknown): { name: string | null; form: string | null } {
  if (isApiError(error, 'conflict') && error.details?.field === 'name') {
    return { name: t('web.folder.nameTaken'), form: null };
  }
  return { name: null, form: errorMessage(error, t) };
}

/**
 * The name of a new folder of `project`, or the new name of `folder`. Each
 * opening starts from the folder's name (or blank); a name that cannot be one
 * is refused before anything is sent, and one the project has already is
 * refused by the server, under the field.
 */
export function FolderNameDialog({
  project,
  folder,
  open,
  onOpenChange,
}: {
  project: Pick<Project, 'id' | 'name'>;
  /** The folder to rename; absent to make a new one. */
  folder?: Folder;
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const { t } = useTranslation();
  const create = useCreateFolder(project.id);
  const rename = useRenameFolder(project.id);
  const pending = create.isPending || rename.isPending;
  const formId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(folder?.name ?? '');
  const [nameError, setNameError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setName(folder?.name ?? '');
      setNameError(null);
      setFormError(null);
    }
  }

  const fail = (error: unknown) => {
    const why = refusal(t, error);
    setNameError(why.name);
    setFormError(why.form);
    if (why.name) input.current?.focus();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    const problem = nameProblem(t, name);
    if (problem) {
      setNameError(problem);
      input.current?.focus();
      return;
    }
    const trimmed = name.trim();
    setFormError(null);
    if (folder === undefined) {
      create.mutate(
        { name: trimmed },
        {
          onSuccess: (made) => {
            onOpenChange(false);
            toast.success(t('web.folder.created', { name: made.name }));
          },
          onError: fail,
        },
      );
      return;
    }
    if (trimmed === folder.name) {
      onOpenChange(false);
      return;
    }
    rename.mutate(
      { id: folder.id, name: trimmed },
      { onSuccess: () => onOpenChange(false), onError: fail },
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={folder ? t('web.folder.renameTitle') : t('web.folder.newTitle')}
      description={folder ? undefined : t('web.folder.newDescription', { project: project.name })}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {t('web.common.cancel')}
          </Button>
          <Button type="submit" form={formId} loading={pending}>
            {folder ? t('web.common.save') : t('web.folder.create')}
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={submit} className="flex flex-col gap-4">
        <Field label={t('web.folder.name')} error={nameError ?? formError}>
          {(control) => (
            <Input
              {...control}
              ref={input}
              value={name}
              maxLength={MAX_NAME}
              autoComplete="off"
              onChange={(event) => {
                setName(event.target.value);
                setNameError(null);
              }}
            />
          )}
        </Field>
      </form>
    </Dialog>
  );
}

/**
 * Asks before deleting `folder`, saying how many of its artifacts move to the
 * top of the project; then goes to the project's page.
 */
export function DeleteFolderDialog({
  project,
  folder,
  open,
  onOpenChange,
}: {
  project: Pick<Project, 'id' | 'name'>;
  folder: Folder;
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const goTo = useGoTo();
  const count = folder.artifact_count;
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('web.folder.deleteTitle', { name: folder.name })}
      body={
        count === 0
          ? t('web.folder.deleteEmpty')
          : t('web.folder.deleteMoves', { count, project: project.name })
      }
      confirmLabel={t('web.folder.delete')}
      tone="danger"
      errorMessage={(error) => errorMessage(error, t)}
      onConfirm={async () => {
        await deleteFolder(folder.id);
        refreshAfterFolderDelete(queryClient, project.id);
        goTo(`/projects/${encodeURIComponent(project.id)}`);
        toast.success(t('web.folder.deleted', { name: folder.name }));
      }}
    />
  );
}
