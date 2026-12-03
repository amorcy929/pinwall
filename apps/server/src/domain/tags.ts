import { compareTags, TAG_LIST_MAX, type TagCount } from '@pinwall/shared';
import type { Db } from '../auth/passkeys.ts';
import { listedArtifacts } from './artifacts.ts';
import { getProject } from './projects.ts';
import type { Scope } from './spaces.ts';

/**
 * The tags of the artifacts `GET /artifacts` lists for `scope` with the same `projectId` and
 * `folderId` (`listedArtifacts`), each with how many of them carry it: the most used first, then
 * by tag as the API sorts tags, at most `TAG_LIST_MAX`. Without `projectId`, artifacts of
 * archived projects are left out; a project that does not exist or that `scope` does not see is
 * 404; a folder that does not exist, or that `scope` does not see, counts nothing.
 *
 * One grouped query. The order and the cut are made here rather than in SQL, where ties would
 * follow each database's collation; the database groups every tag either way, so only the
 * transfer of the rows past the cut is extra.
 */
export async function listTags(
  db: Db,
  scope: Scope,
  p: { projectId?: string; folderId?: string },
): Promise<TagCount[]> {
  if (p.projectId !== undefined) await getProject(db, scope, p.projectId);
  const rows = await listedArtifacts(db, scope, p)
    .innerJoin('artifact_tags', 'artifact_tags.artifact_id', 'artifacts.id')
    .select(['artifact_tags.tag', (eb) => eb.fn.countAll().as('n')])
    .groupBy('artifact_tags.tag')
    .execute();
  return (
    rows
      // Postgres counts as bigint and node-postgres hands those over as strings.
      .map((row) => ({ tag: row.tag, artifact_count: Number(row.n) }))
      .sort((a, b) => b.artifact_count - a.artifact_count || compareTags(a.tag, b.tag))
      .slice(0, TAG_LIST_MAX)
  );
}
