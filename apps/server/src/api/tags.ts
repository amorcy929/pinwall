import { createRoute, type OpenAPIHono } from '@hono/zod-openapi';
import { ErrorBody, TAG_LIST_MAX, TagList } from '@pinwall/shared';
import type { MiddlewareHandler } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../app.ts';
import { requireAuth } from '../auth/guards.ts';
import { scopeOf } from '../domain/spaces.ts';
import { listTags } from '../domain/tags.ts';
import { badRequest } from '../lib/errors.ts';
import { t } from '../lib/i18n.ts';

const error = (description: string) => ({
  description,
  content: { 'application/json': { schema: ErrorBody } },
});

const security: Record<string, string[]>[] = [{ session: [] }, { bearer: [] }];

const TagListQuery = z.object({
  project_id: z.string().min(1).max(100).optional(),
  folder_id: z.string().min(1).max(100).optional(),
});

const listTagsRoute = createRoute({
  method: 'get',
  path: '/tags',
  tags: ['artifacts'],
  summary: 'Count the tags of a list of artifacts',
  description: `The tags of the artifacts \`GET /artifacts\` lists with the same \`project_id\` and \`folder_id\`, each with how many of them carry it: the most used first, then by tag. At most ${TAG_LIST_MAX} tags; there is no next page. \`folder_id\` (a folder's id, or \`none\` for the artifacts at the top of the project) needs \`project_id\`; a folder that does not exist or that you cannot see counts nothing. Artifacts of archived projects are left out unless \`project_id\` names that project.`,
  middleware: [requireAuth] as MiddlewareHandler<AppEnv>[],
  security,
  request: { query: TagListQuery },
  responses: {
    200: {
      description: 'The tags, the most used first',
      content: { 'application/json': { schema: TagList } },
    },
    400: error('`folder_id` without `project_id`'),
    401: error('Not signed in'),
    403: error('A cross-site request with the session cookie (`forbidden`)'),
    404: error('`project_id` names no project (`not_found`)'),
  },
});

const noStore = { 'Cache-Control': 'no-store' };

export function registerTagRoutes(api: OpenAPIHono<AppEnv>): void {
  api.openapi(listTagsRoute, async (c) => {
    const { deps } = c.var;
    const { project_id, folder_id } = c.req.valid('query');
    if (folder_id !== undefined && project_id === undefined) {
      throw badRequest(t('error.validation'), {
        issues: [{ path: 'folder_id', message: 'Only with project_id' }],
      });
    }
    const items = await listTags(deps.db.db, scopeOf(c), {
      ...(project_id === undefined ? {} : { projectId: project_id }),
      ...(folder_id === undefined ? {} : { folderId: folder_id }),
    });
    return c.json({ items }, 200, noStore);
  });
}
