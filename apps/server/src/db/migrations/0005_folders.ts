import { sql } from 'kysely';
import type { DbDialect } from '../connect.ts';
import { bigintCol } from '../dialect.ts';
import type { MigrationDb } from './index.ts';

/**
 * Folders inside a project (v1.5): `folders`, one level deep, each named once per project as
 * `name_key` (`folderKey` in `@pinwall/shared`: NFC, lower-cased) says; and
 * `artifacts.folder_id`, the folder an artifact is in, null at the top of its project. Every
 * existing artifact stays at the top. Deleting a project deletes its folders; deleting a folder
 * clears `folder_id` explicitly too, so its artifacts never depend on SQLite's `foreign_keys`.
 */
export async function up(db: MigrationDb, dialect: DbDialect): Promise<void> {
  const big = bigintCol({ dialect });
  // STRICT, as in 0001: SQLite then rejects values of the wrong type, as Postgres does.
  const folders =
    dialect === 'sqlite'
      ? db.schema.createTable('folders').modifyEnd(sql`strict`)
      : db.schema.createTable('folders');
  await folders
    .addColumn('id', 'text', (c) => c.primaryKey().notNull())
    .addColumn('project_id', 'text', (c) =>
      c.references('projects.id').onDelete('cascade').notNull(),
    )
    .addColumn('name', 'text', (c) => c.notNull())
    .addColumn('name_key', 'text', (c) => c.notNull())
    .addColumn('created_by', 'text', (c) => c.references('users.id').onDelete('set null'))
    .addColumn('created_at', big, (c) => c.notNull())
    .addColumn('updated_at', big, (c) => c.notNull())
    .execute();
  // Also the index that lists a project's folders.
  await db.schema
    .createIndex('folders_project_id_name_key_key')
    .on('folders')
    .columns(['project_id', 'name_key'])
    .unique()
    .execute();
  await db.schema
    .createIndex('folders_created_by_idx')
    .on('folders')
    .column('created_by')
    .execute();

  // SQLite adds a column with a foreign key only when it may be null, as this one is.
  await db.schema
    .alterTable('artifacts')
    .addColumn('folder_id', 'text', (c) => c.references('folders.id').onDelete('set null'))
    .execute();
  await db.schema
    .createIndex('artifacts_folder_id_idx')
    .on('artifacts')
    .column('folder_id')
    .execute();
}
