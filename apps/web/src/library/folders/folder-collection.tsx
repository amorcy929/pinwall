import { Folder as FolderIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { Folder } from '../../api/dto.ts';
import type { LibraryView } from '../view-toggle.tsx';

/** Every column at least 220px wide, as many as fit; as the artifact grid lays them out. */
const GRID = 'grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4';

/** Where a folder's page is. */
export function folderPath(folder: Pick<Folder, 'id' | 'project_id'>): string {
  return `/projects/${encodeURIComponent(folder.project_id)}/folders/${encodeURIComponent(folder.id)}`;
}

/**
 * A project's folders, as tiles in grid view or rows in list view: a folder
 * icon, the name and how many artifacts it holds. Each is a single link to the
 * folder's page whose name is what it shows, the folder's name first (WCAG
 * 2.5.3, Label in Name).
 */
export function FolderCollection({
  folders,
  view,
  label,
}: {
  folders: readonly Folder[];
  view: LibraryView;
  label: string;
}) {
  const { t } = useTranslation();
  const count = (folder: Folder) => t('web.folder.artifacts', { count: folder.artifact_count });

  if (view === 'grid') {
    return (
      <ul aria-label={label} className={GRID}>
        {folders.map((folder) => (
          <li key={folder.id} className="min-w-0">
            <Link
              to={folderPath(folder)}
              className="flex h-full items-center gap-3 rounded-lg border border-border bg-surface px-3.5 py-3 shadow-card transition-[border-color,box-shadow] duration-(--duration-base) hover:border-border-strong/45 hover:shadow-popover"
            >
              <span className="grid size-9 shrink-0 place-items-center rounded-md bg-surface-muted text-fg-muted">
                <FolderIcon aria-hidden="true" className="size-4.5" />
              </span>
              <span className="flex min-w-0 flex-col">
                <span title={folder.name} className="truncate font-medium text-base text-fg">
                  {folder.name}
                </span>{' '}
                <span className="truncate text-fg-muted text-sm">{count(folder)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <ul aria-label={label} className="-mx-2 flex flex-col gap-0.5">
      {folders.map((folder) => (
        <li key={folder.id} className="min-w-0">
          <Link
            to={folderPath(folder)}
            className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-x-4 rounded-lg px-2 py-2 outline-offset-0 transition-colors hover:bg-surface-muted sm:grid-cols-[5.5rem_minmax(0,1fr)]"
          >
            <span className="grid aspect-[16/10] place-items-center rounded-md bg-surface-muted text-fg-muted">
              <FolderIcon aria-hidden="true" className="size-5" />
            </span>
            <span className="flex min-w-0 flex-col">
              <span title={folder.name} className="truncate font-medium text-base text-fg">
                {folder.name}
              </span>{' '}
              <span className="truncate text-fg-muted text-sm">{count(folder)}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
