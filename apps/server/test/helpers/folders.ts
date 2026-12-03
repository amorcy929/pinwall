import { sql } from 'kysely';
import type { TestContext } from './context.ts';

/**
 * Every artifact whose folder is not one of its own project's: there must never be any (folders
 * spec §3). Tests call it after their writes.
 */
export async function strayFolders(ctx: TestContext): Promise<string[]> {
  const { rows } = await sql<{ id: string }>`
    select artifacts.id from artifacts join folders on folders.id = artifacts.folder_id
    where folders.project_id <> artifacts.project_id
  `.execute(ctx.deps.db.db);
  return rows.map((row) => row.id);
}
