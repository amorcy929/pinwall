import { createRoute, type OpenAPIHono } from '@hono/zod-openapi';
import {
  CreateFolderRequest,
  ErrorBody,
  Folder,
  FolderList,
  UpdateFolderRequest,
} from '@pinwall/shared';
import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from '../app.ts';
import { requireAuth } from '../auth/guards.ts';
import {
  createFolder,
  deleteFolder,
  FOLDERS_MAX,
  type FolderWithCount,
  listFolders,
  renameFolder,
} from '../domain/folders.ts';
import { DEFAULT_PROJECT_ID, ensureDefaultProject } from '../domain/projects.ts';
import { scopeOf, seesAll } from '../domain/spaces.ts';
import { jsonBodyLimit } from './body-limit.ts';
import { IdParam } from './pagination.ts';

const error = (description: string) => ({
  description,
  content: { 'application/json': { schema: ErrorBody } },
});

const security: Record<string, string[]>[] = [{ session: [] }, { bearer: [] }];
const authErrors = {
  401: error('Not signed in'),
  403: error('A cross-site request with the session cookie (`forbidden`)'),
};

/** Who may change folders, said once for every write. */
const RULES = `Folders only group the artifacts of a project, one level deep, at most ${FOLDERS_MAX} per project; they follow the project's access. In team mode anyone signed in may make, rename and delete them; in personal mode the project's owner and its editors, not its viewers. A project that is archived keeps its folders as they are.`;

const writeErrors = {
  400: error('Invalid fields: the name is blank, longer than 100 characters, or has `/` in it'),
  401: error('Not signed in'),
  403: error(
    'In personal mode, a viewer of the project (`forbidden`, `details.reason` `role`), or a cross-site request with the session cookie (`forbidden`)',
  ),
};

const listFoldersRoute = createRoute({
  method: 'get',
  path: '/projects/{id}/folders',
  tags: ['folders'],
  summary: "List a project's folders",
  description: `Every folder of the project, by name, with how many artifacts each holds; there is no next page. Everyone who sees the project sees its folders, viewers too. List a folder's artifacts with \`GET /artifacts?folder_id=\`, and those at the top of the project with \`folder_id=none\`.`,
  middleware: [requireAuth] as MiddlewareHandler<AppEnv>[],
  security,
  request: { params: IdParam },
  responses: {
    200: { description: 'The folders', content: { 'application/json': { schema: FolderList } } },
    ...authErrors,
    404: error('No such project (`not_found`)'),
  },
});

const createFolderRoute = createRoute({
  method: 'post',
  path: '/projects/{id}/folders',
  tags: ['folders'],
  summary: 'Make a folder',
  description: `${RULES} A name is trimmed, 1 to 100 characters without \`/\`, and once per project whatever its case.`,
  middleware: [requireAuth, jsonBodyLimit] as MiddlewareHandler<AppEnv>[],
  security,
  request: {
    params: IdParam,
    body: { required: true, content: { 'application/json': { schema: CreateFolderRequest } } },
  },
  responses: {
    201: { description: 'The new folder', content: { 'application/json': { schema: Folder } } },
    ...writeErrors,
    404: error('No such project (`not_found`)'),
    409: error(
      `The project is archived, has a folder of that name in any case (\`conflict\`, \`details.field\` \`name\`), or holds ${FOLDERS_MAX} folders already (\`conflict\`)`,
    ),
  },
});

const renameFolderRoute = createRoute({
  method: 'patch',
  path: '/folders/{id}',
  tags: ['folders'],
  summary: 'Rename a folder',
  description: `${RULES} The new name follows the rules of a new one; changing only its case is allowed.`,
  middleware: [requireAuth, jsonBodyLimit] as MiddlewareHandler<AppEnv>[],
  security,
  request: {
    params: IdParam,
    body: { required: true, content: { 'application/json': { schema: UpdateFolderRequest } } },
  },
  responses: {
    200: { description: 'The folder', content: { 'application/json': { schema: Folder } } },
    ...writeErrors,
    404: error('No such folder (`not_found`)'),
    409: error(
      'The project is archived, or has another folder of that name in any case (`conflict`, `details.field` `name`)',
    ),
  },
});

const deleteFolderRoute = createRoute({
  method: 'delete',
  path: '/folders/{id}',
  tags: ['folders'],
  summary: 'Delete a folder',
  description: `${RULES} Deleting a folder deletes no artifact: those in it move to the top of the project, as they were.`,
  middleware: [requireAuth] as MiddlewareHandler<AppEnv>[],
  security,
  request: { params: IdParam },
  responses: {
    204: { description: 'Deleted; its artifacts are at the top of the project' },
    401: error('Not signed in'),
    403: writeErrors[403],
    404: error('No such folder (`not_found`)'),
    409: error('The project is archived (`conflict`)'),
  },
});

export function toFolder(row: FolderWithCount): Folder {
  return {
    id: row.id,
    project_id: row.project_id,
    name: row.name,
    artifact_count: row.artifact_count,
    created_by: row.created_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

const noStore = { 'Cache-Control': 'no-store' };

export function registerFolderRoutes(api: OpenAPIHono<AppEnv>): void {
  api.openapi(listFoldersRoute, async (c) => {
    const { deps } = c.var;
    const scope = scopeOf(c);
    const { id } = c.req.valid('param');
    // Only where the shared default is everyone's: in personal mode it is nobody's to make.
    if (id === DEFAULT_PROJECT_ID && seesAll(scope)) await ensureDefaultProject(deps);
    const folders = await listFolders(deps.db.db, scope, id);
    return c.json({ items: folders.map(toFolder) }, 200, noStore);
  });

  api.openapi(createFolderRoute, async (c) => {
    const { deps } = c.var;
    const scope = scopeOf(c);
    const { id } = c.req.valid('param');
    if (id === DEFAULT_PROJECT_ID && seesAll(scope)) await ensureDefaultProject(deps);
    const folder = await createFolder(deps, scope, id, c.req.valid('json').name);
    return c.json(toFolder(folder), 201, noStore);
  });

  api.openapi(renameFolderRoute, async (c) => {
    const { deps } = c.var;
    const { id } = c.req.valid('param');
    const folder = await renameFolder(deps, scopeOf(c), id, c.req.valid('json').name);
    return c.json(toFolder(folder), 200, noStore);
  });

  api.openapi(deleteFolderRoute, async (c) => {
    await deleteFolder(c.var.deps, scopeOf(c), c.req.valid('param').id);
    return c.body(null, 204);
  });
}
