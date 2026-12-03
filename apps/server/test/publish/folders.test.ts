import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { UserRow } from '../../src/db/schema.ts';
import { createFolder, FOLDERS_MAX } from '../../src/domain/folders.ts';
import { createProject } from '../../src/domain/projects.ts';
import { SYSTEM_SCOPE } from '../../src/domain/spaces.ts';
import { FixedClock } from '../../src/lib/clock.ts';
import { t } from '../../src/lib/i18n.ts';
import { makeTar } from '../helpers/archives.ts';
import { createSignedInUser } from '../helpers/auth.ts';
import { createTestContext, type TestContext } from '../helpers/context.ts';
import { dialects } from '../helpers/db.ts';
import { strayFolders } from '../helpers/folders.ts';
import { type ErrorJson, restClient } from '../helpers/rest.ts';

const T = Date.UTC(2026, 11, 3);
const FILES = [{ path: 'index.html', content: '<!doctype html><title>Trang</title><h1>x</h1>' }];

describe.each(dialects)('publishing into folders on %s', (dialect) => {
  let ctx: TestContext;
  let member: { user: UserRow; cookie: string };
  let api: ReturnType<typeof restClient>;
  let projectId: string;

  beforeEach(async () => {
    ctx = await createTestContext({ dialect, clock: new FixedClock(T) });
    member = await createSignedInUser(ctx, { kind: 'oidc', name: 'Linh' });
    api = restClient(ctx, member.cookie);
    projectId = (await createProject(ctx.deps, member.user, { name: 'Ra mắt' })).id;
  });
  afterEach(async () => {
    expect(await strayFolders(ctx)).toEqual([]);
    await ctx.close();
  });

  /** The project's folders, by name in code-unit order (the databases' collations differ). */
  const folderRows = async () =>
    (
      await ctx.deps.db.db
        .selectFrom('folders')
        .select(['id', 'name'])
        .where('project_id', '=', projectId)
        .execute()
    ).sort((a, b) => (a.name < b.name ? -1 : 1));

  /** The folder an artifact is in, by its name; null at the top. */
  async function folderOf(artifactId: string): Promise<string | null> {
    const row = await ctx.deps.db.db
      .selectFrom('artifacts')
      .leftJoin('folders', 'folders.id', 'artifacts.folder_id')
      .select('folders.name')
      .where('artifacts.id', '=', artifactId)
      .executeTakeFirstOrThrow();
    return row.name;
  }

  const inline = (target: Record<string, unknown>) =>
    api.post<{ artifact_id: string; version_id: string } & ErrorJson>('/publish/inline', {
      target,
      files: FILES,
    });

  async function counts() {
    const n = async (table: 'artifacts' | 'versions' | 'folders') =>
      Number(
        (
          await ctx.deps.db.db
            .selectFrom(table)
            .select((eb) => eb.fn.countAll().as('n'))
            .executeTakeFirstOrThrow()
        ).n,
      );
    return {
      artifacts: await n('artifacts'),
      versions: await n('versions'),
      folders: await n('folders'),
    };
  }

  test('a new artifact goes into a folder, found without case or made when missing', async () => {
    await createFolder(ctx.deps, SYSTEM_SCOPE, projectId, 'Design docs');

    const existing = await inline({ project_id: projectId, folder: 'DESIGN DOCS' });
    expect(existing.status, JSON.stringify(existing.body)).toBe(201);
    expect(await folderOf(existing.body.artifact_id)).toBe('Design docs');

    const made = await inline({ project_id: projectId, folder: '  Ảnh chụp ' });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(await folderOf(made.body.artifact_id)).toBe('Ảnh chụp');
    expect((await folderRows()).map((f) => f.name)).toEqual(['Design docs', 'Ảnh chụp']);
    const folder = await ctx.deps.db.db
      .selectFrom('folders')
      .selectAll()
      .where('name', '=', 'Ảnh chụp')
      .executeTakeFirstOrThrow();
    expect(folder).toMatchObject({ created_by: member.user.id, created_at: T });

    // Without a project: the default project's folder.
    const inDefault = await inline({ folder: 'Inbox' });
    expect(inDefault.status).toBe(201);
    expect(await folderOf(inDefault.body.artifact_id)).toBe('Inbox');

    // A new version stays where it is.
    const v2 = await api.post<{ artifact_id: string }>('/publish/inline', {
      target: { artifact_id: made.body.artifact_id, expected_version_id: made.body.version_id },
      files: FILES,
    });
    expect(v2.status).toBe(201);
    expect(await folderOf(made.body.artifact_id)).toBe('Ảnh chụp');
  });

  test('a web upload names its folder in the target', async () => {
    const form = new FormData();
    form.append('target', JSON.stringify({ project_id: projectId, folder: 'Uploads' }));
    form.append('file', new Blob(['<h1>Tải lên</h1>'], { type: 'text/html' }), 'index.html');
    const encoded = new Response(form);
    const res = await ctx.request('/api/v1/publish/upload', {
      method: 'POST',
      body: Buffer.from(await encoded.arrayBuffer()),
      headers: {
        cookie: member.cookie,
        origin: ctx.deps.config.publicOrigin,
        'content-type': encoded.headers.get('content-type') ?? '',
      },
    });
    expect(res.status, await res.clone().text()).toBe(201);
    const { artifact_id } = (await res.json()) as { artifact_id: string };
    expect(await folderOf(artifact_id)).toBe('Uploads');
  });

  test('a folder with a new version, or with a bad name, is refused', async () => {
    const first = await inline({ project_id: projectId });
    const refused = await api.post<ErrorJson>('/publish/inline', {
      target: {
        artifact_id: first.body.artifact_id,
        expected_version_id: first.body.version_id,
        folder: 'Docs',
      },
      files: FILES,
    });
    expect(refused.status).toBe(400);
    for (const folder of ['a/b', '', '   ']) {
      expect((await inline({ project_id: projectId, folder })).status, folder).toBe(400);
    }
    expect(await folderRows()).toEqual([]);
  });

  test(`past ${FOLDERS_MAX} folders a publish that would make one stores nothing`, async () => {
    for (let i = 0; i < FOLDERS_MAX; i += 1) {
      await createFolder(ctx.deps, SYSTEM_SCOPE, projectId, `F${i}`);
    }
    const before = await counts();

    const over = await inline({ project_id: projectId, folder: 'One more' });
    expect(over.status).toBe(409);
    expect(over.body.error).toMatchObject({
      code: 'conflict',
      message: t('folder.tooMany', { max: FOLDERS_MAX }),
      details: { field: 'folder' },
    });
    // Refused before the upload too.
    const session = await api.post<ErrorJson>('/publish-sessions', {
      target: { project_id: projectId, folder: 'One more' },
    });
    expect(session.status).toBe(409);
    expect(await counts()).toEqual(before);

    // An existing folder still takes new artifacts.
    expect((await inline({ project_id: projectId, folder: 'f7' })).status).toBe(201);
  });

  test('publishes that make one folder at once make it once', async () => {
    // Two at once: as many publishes as one person may run together.
    const answers = await Promise.all([
      inline({ project_id: projectId, folder: 'Together' }),
      inline({ project_id: projectId, folder: 'together' }),
    ]);
    expect(answers.map((r) => r.status)).toEqual([201, 201]);
    // Whichever came first named it.
    const folders = await folderRows();
    expect(folders).toHaveLength(1);
    expect(['Together', 'together']).toContain(folders[0]?.name);
    for (const r of answers) expect(await folderOf(r.body.artifact_id)).toBe(folders[0]?.name);
  });

  test('deleting a folder while artifacts move into it leaves each one in a folder that exists', async () => {
    const pages = [];
    for (let i = 0; i < 3; i += 1)
      pages.push(await inline({ project_id: projectId, folder: 'Old' }));
    const target = await createFolder(ctx.deps, SYSTEM_SCOPE, projectId, 'Target');
    const answers = await Promise.all([
      api.del(`/folders/${target.id}`),
      ...pages.map((p) => api.patch(`/artifacts/${p.body.artifact_id}`, { folder_id: target.id })),
    ]);
    expect(answers[0]?.status).toBe(204);
    // Each move went in before the delete (and then out with it) or found the folder gone.
    for (const r of answers.slice(1)) expect([200, 404]).toContain(r.status);
    for (const p of pages) expect([null, 'Old']).toContain(await folderOf(p.body.artifact_id));
  });

  test('an upload URL keeps its folder until the upload commits', async () => {
    const session = await api.post<{ upload_url: string }>('/publish-sessions', {
      target: { project_id: projectId, folder: 'Later' },
    });
    expect(session.status).toBe(201);
    // Nothing is made until the files arrive.
    expect(await folderRows()).toEqual([]);
    const body = await makeTar([{ name: 'index.html', body: '<h1>Sau</h1>' }], { gzip: true });
    const up = await ctx.app.request(session.body.upload_url, { method: 'POST', body });
    expect(up.status, await up.clone().text()).toBe(201);
    const { artifact_id } = (await up.json()) as { artifact_id: string };
    expect(await folderOf(artifact_id)).toBe('Later');
  });
});
