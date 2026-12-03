import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { createFolder } from '../../src/domain/folders.ts';
import { createProject } from '../../src/domain/projects.ts';
import { SYSTEM_SCOPE } from '../../src/domain/spaces.ts';
import { FixedClock } from '../../src/lib/clock.ts';
import { t } from '../../src/lib/i18n.ts';
import { makeTar } from '../helpers/archives.ts';
import { createSignedInUser, createUserToken } from '../helpers/auth.ts';
import { createTestContext, type TestContext } from '../helpers/context.ts';
import { dialects } from '../helpers/db.ts';
import { strayFolders } from '../helpers/folders.ts';
import { callText, connectMcp, uploadUrlOf } from '../helpers/mcp.ts';

const T = Date.UTC(2026, 11, 3);
const FILES = [{ path: 'index.html', content: '<!doctype html><title>Trang</title><h1>x</h1>' }];

describe.each(dialects)('MCP tools and folders on %s', (dialect) => {
  let ctx: TestContext;
  let client: Client;
  let projectId: string;

  beforeEach(async () => {
    ctx = await createTestContext({ dialect, clock: new FixedClock(T) });
    const member = await createSignedInUser(ctx, { kind: 'oidc', name: 'Linh' });
    client = await connectMcp(ctx, { bearer: await createUserToken(ctx, member.user.id) });
    projectId = (await createProject(ctx.deps, member.user, { name: 'Ra mắt' })).id;
  });
  afterEach(async () => {
    expect(await strayFolders(ctx)).toEqual([]);
    await client.close();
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

  const call = (name: string, args: Record<string, unknown> = {}) => callText(client, name, args);
  async function ok(name: string, args: Record<string, unknown> = {}): Promise<string> {
    const r = await call(name, args);
    expect(r.isError, r.text).toBe(false);
    return r.text;
  }
  const artifactIdOf = (text: string) => /artifact_id (art_\S+)\)/.exec(text)?.[1] ?? '';

  test('both publish tools take folder for a new artifact, and only for one', async () => {
    const inlined = await ok('publish_inline', {
      project_id: projectId,
      folder: 'design',
      files: FILES,
    });
    expect(await folderOf(artifactIdOf(inlined))).toBe('design');
    const again = await ok('publish_inline', {
      project_id: projectId,
      folder: 'Design',
      files: FILES,
    });
    expect(await folderOf(artifactIdOf(again))).toBe('design');

    const text = await ok('create_publish_session', { project_id: projectId, folder: 'Agent' });
    const body = await makeTar([{ name: 'index.html', body: '<h1>A</h1>' }], { gzip: true });
    const up = await ctx.app.request(uploadUrlOf(text), { method: 'POST', body });
    expect(up.status).toBe(201);
    expect(await folderOf(((await up.json()) as { artifact_id: string }).artifact_id)).toBe(
      'Agent',
    );

    const mixed = await call('publish_inline', {
      artifact_id: artifactIdOf(inlined),
      expected_version_id: 'ver_x',
      folder: 'Design',
      files: FILES,
    });
    expect(mixed.isError).toBe(true);
    expect(mixed.text).toContain(t('mcp.publish.mixedTarget'));
    expect((await folderRows()).map((f) => f.name)).toEqual(['Agent', 'design']);
  });

  test('the tools describe folder', async () => {
    const { tools } = await client.listTools();
    for (const name of ['create_publish_session', 'publish_inline']) {
      const schema = tools.find((tool) => tool.name === name)?.inputSchema as {
        properties: Record<string, { description?: string }>;
      };
      expect(schema.properties.folder?.description, name).toBe(
        'Folder of the project to put the new artifact in, by name; made if missing.',
      );
    }
    const list = tools.find((tool) => tool.name === 'list_artifacts')?.inputSchema as {
      properties: Record<string, unknown>;
    };
    expect(list.properties.folder).toBeDefined();
  });

  test('get_project lists the folders after the instructions, only when there are any', async () => {
    const bare = await ok('get_project', { project_id: projectId });
    expect(bare).not.toContain(t('mcp.project.folders'));

    await createFolder(ctx.deps, SYSTEM_SCOPE, projectId, 'Sprint 10');
    await createFolder(ctx.deps, SYSTEM_SCOPE, projectId, 'Sprint 2');
    await ok('publish_inline', { project_id: projectId, folder: 'Sprint 2', files: FILES });
    const text = await ok('get_project', { project_id: projectId });
    const lines = text.split('\n');
    const at = lines.indexOf(t('mcp.project.folders'));
    expect(at).toBeGreaterThan(lines.indexOf(t('mcp.project.noInstructions')));
    expect(lines.slice(at + 1, at + 3)).toEqual([
      t('mcp.project.folderItem', { name: 'Sprint 2', count: 1 }),
      t('mcp.project.folderItem', { name: 'Sprint 10', count: 0 }),
    ]);
    expect(lines[at + 3]).toBe(t('mcp.project.notes'));
  });

  test('list_artifacts lists a folder by name, or the top with ""', async () => {
    const inFolder = artifactIdOf(
      await ok('publish_inline', { project_id: projectId, folder: 'Docs', files: FILES }),
    );
    const atTop = artifactIdOf(await ok('publish_inline', { project_id: projectId, files: FILES }));

    const all = await ok('list_artifacts', { project_id: projectId });
    const lineOf = (text: string, id: string) =>
      text.split('\n').find((line) => line.startsWith(`- ${id}:`)) ?? '';
    expect(lineOf(all, inFolder)).toContain(t('mcp.artifact.folder', { folder: 'Docs' }));
    expect(lineOf(all, atTop)).not.toContain('folder:');

    const docs = await ok('list_artifacts', { project_id: projectId, folder: 'docs' });
    expect(lineOf(docs, inFolder)).not.toBe('');
    expect(lineOf(docs, atTop)).toBe('');
    const top = await ok('list_artifacts', { project_id: projectId, folder: '' });
    expect(lineOf(top, atTop)).not.toBe('');
    expect(lineOf(top, inFolder)).toBe('');

    const unknown = await call('list_artifacts', { project_id: projectId, folder: 'Nope' });
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toContain(t('mcp.artifacts.noFolder', { name: 'Nope' }));
    const noProject = await call('list_artifacts', { folder: 'Docs' });
    expect(noProject.isError).toBe(true);
    expect(noProject.text).toContain(t('mcp.artifacts.folderProject'));
  });
});
