import { folderKey } from '@pinwall/shared';
import type { Transaction } from 'kysely';
import type { Db } from '../auth/passkeys.ts';
import type { DbDialect } from '../db/connect.ts';
import { isUniqueViolation } from '../db/errors.ts';
import type { Database, FolderRow, ProjectRow } from '../db/schema.ts';
import type { AppDeps } from '../deps.ts';
import { conflict, notFound } from '../lib/errors.ts';
import { t } from '../lib/i18n.ts';
import { newId } from '../lib/ids.ts';
import { getProject } from './projects.ts';
import { assertCan, holdRoleIn, type Scope, whereVisible } from './spaces.ts';

/** A project holds at most this many folders: any real grouping, and a list without pages. */
export const FOLDERS_MAX = 200;

export type FolderWithCount = FolderRow & { artifact_count: number };

/** Folders list by name, without case, with numbers in order ("Sprint 2" before "Sprint 10"). */
const BY_NAME = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

const folderNotFound = (details?: Record<string, unknown>) =>
  notFound(t('folder.notFound'), details);
/** The 409 for a name another folder of the project has, in any case. */
const nameTaken = () => conflict(t('folder.nameTaken'), { field: 'name' });
/** The 409 past `FOLDERS_MAX`; `field` only when a field named the folder to make (`folder`). */
const tooMany = (field: string | null) =>
  conflict(t('folder.tooMany', { max: FOLDERS_MAX }), {
    ...(field === null ? {} : { field }),
    max: FOLDERS_MAX,
  });

/** Who made a folder: the viewer, or nobody for the system. */
const creatorOf = (scope: Scope) => (scope.kind === 'viewer' ? scope.user.id : null);

/**
 * Every folder of the project `projectId`, by name, each with the number of artifacts in it. The
 * project must be one `scope` sees, whatever their role (else 404, as for a missing one).
 */
export async function listFolders(
  db: Db,
  scope: Scope,
  projectId: string,
): Promise<FolderWithCount[]> {
  await getProject(db, scope, projectId);
  const rows = await db
    .selectFrom('folders')
    .selectAll()
    .where('project_id', '=', projectId)
    .execute();
  return withFolderCounts(db, sortFolders(rows));
}

/** `folders` by name; two names differ in their keys, so the order is the same on each database. */
export function sortFolders<F extends Pick<FolderRow, 'id' | 'name_key'>>(folders: F[]): F[] {
  return folders.sort(
    (a, b) => BY_NAME.compare(a.name_key, b.name_key) || (a.name_key < b.name_key ? -1 : 1),
  );
}

/** The folders with the number of artifacts in each, in one query. */
export async function withFolderCounts(
  db: Db,
  folders: readonly FolderRow[],
): Promise<FolderWithCount[]> {
  if (folders.length === 0) return [];
  const counts = await db
    .selectFrom('artifacts')
    .select(['folder_id', (eb) => eb.fn.countAll().as('n')])
    .where(
      'folder_id',
      'in',
      folders.map((folder) => folder.id),
    )
    .groupBy('folder_id')
    .execute();
  // Postgres counts as bigint and node-postgres hands those over as strings.
  const byFolder = new Map(counts.map((row) => [row.folder_id, Number(row.n)]));
  return folders.map((folder) => ({ ...folder, artifact_count: byFolder.get(folder.id) ?? 0 }));
}

/**
 * The folder of the project `projectId` named `name`, compared as `folderKey` does, or null when
 * it has none. The project must be one `scope` sees (else 404, as for a missing one).
 */
export async function findFolder(
  db: Db,
  scope: Scope,
  projectId: string,
  name: string,
): Promise<FolderRow | null> {
  await getProject(db, scope, projectId);
  const folder = await db
    .selectFrom('folders')
    .selectAll()
    .where('project_id', '=', projectId)
    .where('name_key', '=', folderKey(name))
    .executeTakeFirst();
  return folder ?? null;
}

/** The folder `id`, if `scope` sees its project; 404 for a missing one and one it does not see. */
export async function getFolder(db: Db, scope: Scope, id: string): Promise<FolderRow> {
  const folder = await whereVisible(
    db.selectFrom('folders').selectAll().where('id', '=', id),
    scope,
    'folders.project_id',
  ).executeTakeFirst();
  if (folder === undefined) throw folderNotFound();
  return folder;
}

/** How a write holds the project: FOR UPDATE to add a folder under the cap, else FOR SHARE. */
type Hold = 'update' | 'share';

/**
 * The project `projectId`, which `scope` must see (else 404) and in which it may manage folders
 * (else 403), held until `trx` ends on Postgres: FOR UPDATE when a folder may be added, so
 * additions to one project take turns and the cap holds, else FOR SHARE, so archiving it waits.
 * On SQLite a transaction already has the database to itself. 409 when the project is archived.
 */
async function holdForFolders(
  trx: Transaction<Database>,
  dialect: DbDialect,
  scope: Scope,
  projectId: string,
  hold: Hold,
): Promise<ProjectRow> {
  const project = await whereVisible(
    trx.selectFrom('projects').selectAll().where('id', '=', projectId),
    scope,
    'projects.id',
  )
    .$if(dialect === 'postgres', (qb) => (hold === 'update' ? qb.forUpdate() : qb.forShare()))
    .executeTakeFirst();
  if (project === undefined) throw notFound(t('project.notFound'));
  // The role in a statement after the hold: the one above saw the memberships of before any wait.
  assertCan(scope, await holdRoleIn(trx, dialect, scope, project.id), 'manageFolders');
  if (project.archived_at !== null) throw conflict(t('folder.archived'));
  return project;
}

/** Runs `write`, turning a duplicate name the unique index caught into `nameTaken`. */
async function withNameCheck<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (isUniqueViolation(error)) throw nameTaken();
    throw error;
  }
}

/**
 * Adds the folder `name` to the project in `trx`, which holds the project for update (or is
 * SQLite's). 409 for a name the project has already, in any case (`details.field` `name`), and
 * past `FOLDERS_MAX` folders (with `details.field` `field`, when there is one).
 */
async function insertFolder(
  trx: Transaction<Database>,
  p: {
    projectId: string;
    name: string;
    createdBy: string | null;
    now: number;
    field: string | null;
  },
): Promise<FolderRow> {
  const name = p.name.trim();
  const key = folderKey(name);
  const taken = await trx
    .selectFrom('folders')
    .select('id')
    .where('project_id', '=', p.projectId)
    .where('name_key', '=', key)
    .executeTakeFirst();
  if (taken !== undefined) throw nameTaken();
  await assertRoom(trx, p.projectId, p.field);
  const folder: FolderRow = {
    id: newId('fld'),
    project_id: p.projectId,
    name,
    name_key: key,
    created_by: p.createdBy,
    created_at: p.now,
    updated_at: p.now,
  };
  await trx.insertInto('folders').values(folder).execute();
  return folder;
}

/** 409 when the project has `FOLDERS_MAX` folders already (see `tooMany` for `field`). */
async function assertRoom(db: Db, projectId: string, field: string | null): Promise<void> {
  const { n } = await db
    .selectFrom('folders')
    .select((eb) => eb.fn.countAll().as('n'))
    .where('project_id', '=', projectId)
    .executeTakeFirstOrThrow();
  if (Number(n) >= FOLDERS_MAX) throw tooMany(field);
}

/**
 * Makes a folder in the project `projectId`. The project must be one `scope` sees (else 404) and
 * may manage folders in (else 403), not archived (409). 409 `conflict` with `details.field`
 * `name` for a name the project has already, in any case; 409 without a field past
 * `FOLDERS_MAX` folders, which no other name would fix.
 */
export function createFolder(
  deps: AppDeps,
  scope: Scope,
  projectId: string,
  name: string,
): Promise<FolderWithCount> {
  const { db, dialect } = deps.db;
  return withNameCheck(() =>
    db.transaction().execute(async (trx) => {
      await holdForFolders(trx, dialect, scope, projectId, 'update');
      const folder = await insertFolder(trx, {
        projectId,
        name,
        createdBy: creatorOf(scope),
        now: deps.clock.now(),
        field: null,
      });
      return { ...folder, artifact_count: 0 };
    }),
  );
}

/**
 * The folder `id`, which `scope` must see, held for update until `trx` ends, with its project
 * held as `holdForFolders` holds it for a change that adds none. 404 for a folder that is gone,
 * or went while the hold waited.
 */
async function holdFolder(
  trx: Transaction<Database>,
  dialect: DbDialect,
  scope: Scope,
  id: string,
): Promise<FolderRow> {
  const found = await getFolder(trx, scope, id);
  await holdForFolders(trx, dialect, scope, found.project_id, 'share');
  const folder = await trx
    .selectFrom('folders')
    .selectAll()
    .where('id', '=', id)
    .$if(dialect === 'postgres', (qb) => qb.forUpdate())
    .executeTakeFirst();
  if (folder === undefined) throw folderNotFound();
  return folder;
}

/**
 * Renames the folder `id`; the rules of `createFolder` apply. A new name that differs only in
 * case is allowed, as it names the same folder.
 */
export function renameFolder(
  deps: AppDeps,
  scope: Scope,
  id: string,
  name: string,
): Promise<FolderWithCount> {
  const { db, dialect } = deps.db;
  return withNameCheck(() =>
    db.transaction().execute(async (trx) => {
      const folder = await holdFolder(trx, dialect, scope, id);
      const trimmed = name.trim();
      let renamed = folder;
      if (trimmed !== folder.name) {
        const key = folderKey(trimmed);
        const taken = await trx
          .selectFrom('folders')
          .select('id')
          .where('project_id', '=', folder.project_id)
          .where('name_key', '=', key)
          .where('id', '<>', id)
          .executeTakeFirst();
        if (taken !== undefined) throw nameTaken();
        const change = { name: trimmed, name_key: key, updated_at: deps.clock.now() };
        await trx.updateTable('folders').set(change).where('id', '=', id).execute();
        renamed = { ...folder, ...change };
      }
      const [counted] = await withFolderCounts(trx, [renamed]);
      return counted ?? { ...renamed, artifact_count: 0 };
    }),
  );
}

/**
 * Deletes the folder `id`, in one transaction: its artifacts move to the top of the project
 * first, their `updated_at` as it was (they did not change), then the folder goes. The rules of
 * `createFolder` apply. Returns how many artifacts moved.
 */
export function deleteFolder(deps: AppDeps, scope: Scope, id: string): Promise<number> {
  const { db, dialect } = deps.db;
  return db.transaction().execute(async (trx) => {
    await holdFolder(trx, dialect, scope, id);
    const moved = await trx
      .updateTable('artifacts')
      .set({ folder_id: null })
      .where('folder_id', '=', id)
      .executeTakeFirst();
    await trx.deleteFrom('folders').where('id', '=', id).execute();
    return Number(moved.numUpdatedRows);
  });
}

/**
 * The folder `id` of the project `projectId`, for a publish that names it by id; 404 with
 * `details.field` `folder_id` for one of another project or none. In a transaction on Postgres
 * (`dialect` given) it stays share-locked until the commit, so deleting it waits for the publish,
 * and one deleted meanwhile is not found.
 */
export async function assertFolderOf(
  db: Db,
  projectId: string,
  id: string,
  dialect?: DbDialect,
): Promise<FolderRow> {
  const folder = await db
    .selectFrom('folders')
    .selectAll()
    .where('id', '=', id)
    .where('project_id', '=', projectId)
    .$if(dialect === 'postgres', (qb) => qb.forShare())
    .executeTakeFirst();
  if (folder === undefined) throw folderNotFound({ field: 'folder_id' });
  return folder;
}

/**
 * Before an upload is read: 409 when a publish into the folder `name` of the project would have
 * to make it, and the project has no room for another. The commit checks again
 * (`resolveFolder`).
 */
export async function checkFolderRoom(db: Db, projectId: string, name: string): Promise<void> {
  const existing = await db
    .selectFrom('folders')
    .select('id')
    .where('project_id', '=', projectId)
    .where('name_key', '=', folderKey(name))
    .executeTakeFirst();
  if (existing === undefined) await assertRoom(db, projectId, 'folder');
}

/**
 * The folder `name` of the project, compared as `folderKey` does, for a publish in `trx`. With
 * `create`, a folder that does not exist is made, as `createdBy`, against `FOLDERS_MAX` (409 with
 * `details.field` `folder` past it); `trx` must hold the project for update on Postgres, so that
 * no other change to its folders runs meanwhile. Without, null when there is none.
 */
export async function resolveFolder(
  trx: Transaction<Database>,
  projectId: string,
  name: string,
  o: { create: false } | { create: true; createdBy: string | null; now: number },
): Promise<FolderRow | null> {
  const found = await trx
    .selectFrom('folders')
    .selectAll()
    .where('project_id', '=', projectId)
    .where('name_key', '=', folderKey(name))
    .executeTakeFirst();
  if (found !== undefined) return found;
  if (!o.create) return null;
  return insertFolder(trx, {
    projectId,
    name,
    createdBy: o.createdBy,
    now: o.now,
    field: 'folder',
  });
}

/** Each of `ids`' folder as an artifact shows it, in one query. */
export async function getFolderNames(
  db: Db,
  ids: readonly string[],
): Promise<Map<string, { id: string; name: string }>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .selectFrom('folders')
    .select(['id', 'name'])
    .where('id', 'in', [...new Set(ids)])
    .execute();
  return new Map(rows.map((row) => [row.id, { id: row.id, name: row.name }]));
}
