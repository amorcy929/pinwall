import { ArtifactList, ArtifactSummary, Folder, FolderList } from '@pinwall/shared';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { UserRow } from '../../src/db/schema.ts';
import { createFolder, FOLDERS_MAX } from '../../src/domain/folders.ts';
import { createProject, updateProject } from '../../src/domain/projects.ts';
import { SYSTEM_SCOPE } from '../../src/domain/spaces.ts';
import { FixedClock } from '../../src/lib/clock.ts';
import { t } from '../../src/lib/i18n.ts';
import { createSignedInUser } from '../helpers/auth.ts';
import { createTestContext, type TestContext } from '../helpers/context.ts';
import { dialects } from '../helpers/db.ts';
import { strayFolders } from '../helpers/folders.ts';
import { publishFiles } from '../helpers/publish.ts';
import { type ErrorJson, restClient } from '../helpers/rest.ts';

const T = Date.UTC(2026, 11, 3);
const PAGE = { 'index.html': '<!doctype html><h1>Hello</h1>' };

describe.each(dialects)('folders over REST on %s', (dialect) => {
  let ctx: TestContext;
  let clock: FixedClock;
  let member: { user: UserRow; cookie: string };
  let api: ReturnType<typeof restClient>;
  let projectId: string;

  beforeEach(async () => {
    clock = new FixedClock(T);
    ctx = await createTestContext({ dialect, clock });
    member = await createSignedInUser(ctx, { kind: 'oidc', name: 'Linh' });
    api = restClient(ctx, member.cookie);
    projectId = (await createProject(ctx.deps, member.user, { name: 'Ra mắt' })).id;
  });
  afterEach(async () => {
    expect(await strayFolders(ctx)).toEqual([]);
    await ctx.close();
  });

  const publish = (o: { projectId?: string; folder?: string; name?: string } = {}) =>
    publishFiles(ctx, member.user, PAGE, {
      kind: 'new_artifact',
      projectId: o.projectId ?? projectId,
      name: o.name ?? null,
      tags: [],
      ...(o.folder === undefined ? {} : { folder: o.folder }),
    });

  const makeFolder = async (name: string, project = projectId): Promise<Folder> => {
    const r = await api.post<Folder>(`/projects/${project}/folders`, { name });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return Folder.parse(r.body);
  };

  const folders = async (project = projectId): Promise<Folder[]> => {
    const r = await api.get(`/projects/${project}/folders`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return FolderList.parse(r.body).items;
  };

  const listed = async (query: string): Promise<string[]> => {
    const r = await api.get(`/artifacts?${query}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return ArtifactList.parse(r.body).items.map((a) => a.name);
  };

  const artifactRow = (id: string) =>
    ctx.deps.db.db
      .selectFrom('artifacts')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirstOrThrow();

  test('a folder is made, listed by name with its count, renamed and deleted', async () => {
    const docs = await makeFolder('  Design docs ');
    expect(docs).toEqual({
      id: expect.stringMatching(/^fld_[0-9a-z]{20}$/),
      project_id: projectId,
      name: 'Design docs',
      artifact_count: 0,
      created_by: member.user.id,
      created_at: T,
      updated_at: T,
    });
    await makeFolder('Sprint 10');
    await makeFolder('sprint 2');
    await makeFolder('Ảnh');
    await publish({ folder: 'design docs' });
    await publish({ folder: 'Design Docs' });

    expect((await folders()).map((f) => [f.name, f.artifact_count])).toEqual([
      ['Ảnh', 0],
      ['Design docs', 2],
      ['sprint 2', 0],
      ['Sprint 10', 0],
    ]);

    clock.advance(1000);
    const renamed = await api.patch<Folder>(`/folders/${docs.id}`, { name: 'Thiết kế' });
    expect(renamed.status).toBe(200);
    expect(renamed.body).toMatchObject({
      name: 'Thiết kế',
      artifact_count: 2,
      updated_at: T + 1000,
    });
    // Only the case changes: it is the same folder.
    const recased = await api.patch<Folder>(`/folders/${docs.id}`, { name: 'THIẾT KẾ' });
    expect(recased.status).toBe(200);
    expect(recased.body.name).toBe('THIẾT KẾ');

    expect((await api.del(`/folders/${docs.id}`)).status).toBe(204);
    expect((await folders()).map((f) => f.name)).toEqual(['Ảnh', 'sprint 2', 'Sprint 10']);
    expect((await api.del(`/folders/${docs.id}`)).status).toBe(404);
    const renameGone = await api.patch<ErrorJson>(`/folders/${docs.id}`, { name: 'x' });
    expect(renameGone.status).toBe(404);
    expect(renameGone.body.error.message).toBe(t('folder.notFound'));
  });

  test('a name is once per project in any case, has no slash and is not blank', async () => {
    const docs = await makeFolder('Docs');
    const other = (await createProject(ctx.deps, member.user, { name: 'Khác' })).id;
    await makeFolder('docs', other);
    for (const name of ['docs', 'DOCS', ' Docs ']) {
      const r = await api.post<ErrorJson>(`/projects/${projectId}/folders`, { name });
      expect(r.status, name).toBe(409);
      expect(r.body.error).toMatchObject({
        code: 'conflict',
        message: t('folder.nameTaken'),
        details: { field: 'name' },
      });
    }
    const notes = await makeFolder('Notes');
    const taken = await api.patch<ErrorJson>(`/folders/${notes.id}`, { name: 'DOCS' });
    expect(taken.status).toBe(409);
    expect(taken.body.error.details).toEqual({ field: 'name' });

    for (const name of ['a/b', '/', '', '   ', 'x'.repeat(101), 'tab\there']) {
      const made = await api.post(`/projects/${projectId}/folders`, { name });
      expect(made.status, JSON.stringify(name)).toBe(400);
      const renamed = await api.patch(`/folders/${docs.id}`, { name });
      expect(renamed.status, JSON.stringify(name)).toBe(400);
    }
    expect((await folders()).map((f) => f.name)).toEqual(['Docs', 'Notes']);
  });

  test(`a project holds at most ${FOLDERS_MAX} folders`, async () => {
    const scope = SYSTEM_SCOPE;
    for (let i = 0; i < FOLDERS_MAX - 1; i += 1) {
      await createFolder(ctx.deps, scope, projectId, `F${i}`);
    }
    await makeFolder('Last');
    const over = await api.post<ErrorJson>(`/projects/${projectId}/folders`, { name: 'One more' });
    expect(over.status).toBe(409);
    expect(over.body.error).toMatchObject({
      code: 'conflict',
      message: t('folder.tooMany', { max: FOLDERS_MAX }),
    });
    // Not the name's fault: the dialog shows it for the form, not under the name.
    expect(over.body.error.details).not.toHaveProperty('field');
    expect(await folders()).toHaveLength(FOLDERS_MAX);
    // Renaming one adds none.
    const last = (await folders()).find((f) => f.name === 'Last');
    expect((await api.patch(`/folders/${last?.id}`, { name: 'Final' })).status).toBe(200);
  });

  test('an archived project keeps its folders as they are', async () => {
    const docs = await makeFolder('Docs');
    await updateProject(ctx.deps, SYSTEM_SCOPE, projectId, { archived: true });
    const refused = [
      await api.post<ErrorJson>(`/projects/${projectId}/folders`, { name: 'New' }),
      await api.patch<ErrorJson>(`/folders/${docs.id}`, { name: 'Renamed' }),
      await api.del<ErrorJson>(`/folders/${docs.id}`),
    ];
    for (const r of refused) {
      expect(r.status).toBe(409);
      expect(r.body.error.message).toBe(t('folder.archived'));
    }
    // Still listed.
    expect((await folders()).map((f) => f.name)).toEqual(['Docs']);
  });

  test('a missing project or folder answers 404', async () => {
    const missing = 'prj_zzzzzzzzzzzzzzzzzzzz';
    expect((await api.get(`/projects/${missing}/folders`)).status).toBe(404);
    expect((await api.post(`/projects/${missing}/folders`, { name: 'x' })).status).toBe(404);
    expect((await api.patch('/folders/fld_zzzzzzzzzzzzzzzzzzzz', { name: 'x' })).status).toBe(404);
    expect((await api.del('/folders/fld_zzzzzzzzzzzzzzzzzzzz')).status).toBe(404);
  });

  test('deleting a folder moves its artifacts to the top, their updated_at as it was', async () => {
    const docs = await makeFolder('Docs');
    const a = await publish({ folder: 'Docs', name: 'A' });
    const b = await publish({ folder: 'Docs', name: 'B' });
    const top = await publish({ name: 'Top' });
    clock.advance(60_000);

    expect((await api.del(`/folders/${docs.id}`)).status).toBe(204);

    for (const { artifact } of [a, b, top]) {
      const row = await artifactRow(artifact.id);
      expect(row.folder_id).toBeNull();
      expect(row.updated_at).toBe(T);
    }
    expect((await listed(`project_id=${projectId}&folder_id=none`)).sort()).toEqual([
      'A',
      'B',
      'Top',
    ]);
  });

  test('an artifact goes into a folder and out, as an update', async () => {
    const docs = await makeFolder('Docs');
    const { artifact } = await publish({ name: 'Page' });
    clock.advance(1000);

    const moved = await api.patch<ArtifactSummary>(`/artifacts/${artifact.id}`, {
      folder_id: docs.id,
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(ArtifactSummary.parse(moved.body)).toMatchObject({
      folder: { id: docs.id, name: 'Docs' },
      updated_at: T + 1000,
    });
    expect((await artifactRow(artifact.id)).folder_id).toBe(docs.id);

    // The same folder again changes nothing.
    clock.advance(1000);
    const again = await api.patch<ArtifactSummary>(`/artifacts/${artifact.id}`, {
      folder_id: docs.id,
    });
    expect(again.body.updated_at).toBe(T + 1000);

    const out = await api.patch<ArtifactSummary>(`/artifacts/${artifact.id}`, { folder_id: null });
    expect(out.body).toMatchObject({ folder: null, updated_at: T + 2000 });
    expect((await artifactRow(artifact.id)).folder_id).toBeNull();
  });

  test('a folder of another project, or none at all, is 404 and changes nothing', async () => {
    const other = (await createProject(ctx.deps, member.user, { name: 'Khác' })).id;
    const theirs = await makeFolder('Theirs', other);
    const { artifact } = await publish({ name: 'Page' });

    for (const folderId of [theirs.id, 'fld_zzzzzzzzzzzzzzzzzzzz']) {
      const r = await api.patch<ErrorJson>(`/artifacts/${artifact.id}`, {
        folder_id: folderId,
        name: 'Renamed',
      });
      expect(r.status).toBe(404);
      expect(r.body.error).toMatchObject({
        code: 'not_found',
        message: t('folder.notFound'),
        details: { field: 'folder_id' },
      });
    }
    expect(await artifactRow(artifact.id)).toMatchObject({ name: 'Page', folder_id: null });
  });

  test('a move to another project keeps the folder one of its own', async () => {
    const other = (await createProject(ctx.deps, member.user, { name: 'Khác' })).id;
    const here = await makeFolder('Here');
    const there = await makeFolder('There', other);
    const { artifact } = await publish({ folder: 'Here' });

    // Without folder_id: the top of the new project.
    const moved = await api.patch<ArtifactSummary>(`/artifacts/${artifact.id}`, {
      project_id: other,
    });
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ project_id: other, folder: null });
    expect(await strayFolders(ctx)).toEqual([]);

    // With a folder of the new project: in it.
    const back = await api.patch<ArtifactSummary>(`/artifacts/${artifact.id}`, {
      project_id: projectId,
      folder_id: here.id,
    });
    expect(back.body).toMatchObject({ project_id: projectId, folder: { id: here.id } });
    expect(await strayFolders(ctx)).toEqual([]);

    // With a folder of the project it leaves: refused, and it stays.
    const refused = await api.patch(`/artifacts/${artifact.id}`, {
      project_id: other,
      folder_id: here.id,
    });
    expect(refused.status).toBe(404);
    expect(await artifactRow(artifact.id)).toMatchObject({
      project_id: projectId,
      folder_id: here.id,
    });

    const across = await api.patch<ArtifactSummary>(`/artifacts/${artifact.id}`, {
      project_id: other,
      folder_id: there.id,
    });
    expect(across.body).toMatchObject({ project_id: other, folder: { id: there.id } });
  });

  test('lists filter by folder, by none, and with a search', async () => {
    const docs = await makeFolder('Docs');
    const other = (await createProject(ctx.deps, member.user, { name: 'Khác' })).id;
    await publish({ folder: 'Docs', name: 'Pricing plan' });
    await publish({ folder: 'Docs', name: 'Roadmap' });
    await publish({ name: 'Pricing top' });
    await publish({ projectId: other, name: 'Pricing elsewhere' });

    expect((await listed(`project_id=${projectId}&folder_id=${docs.id}`)).sort()).toEqual([
      'Pricing plan',
      'Roadmap',
    ]);
    expect(await listed(`project_id=${projectId}&folder_id=none`)).toEqual(['Pricing top']);
    expect((await listed('folder_id=none')).sort()).toEqual(['Pricing elsewhere', 'Pricing top']);
    expect(await listed(`folder_id=${docs.id}&q=pricing`)).toEqual(['Pricing plan']);
    expect(await listed(`project_id=${projectId}&folder_id=none&q=pricing`)).toEqual([
      'Pricing top',
    ]);
    // A folder that is not there lists nothing, as an unknown tag does.
    expect(await listed('folder_id=fld_zzzzzzzzzzzzzzzzzzzz')).toEqual([]);

    const all = await api.get(`/artifacts?project_id=${projectId}`);
    const byName = new Map(
      ArtifactList.parse(all.body).items.map((a) => [a.name, a.folder] as const),
    );
    expect(byName.get('Roadmap')).toEqual({ id: docs.id, name: 'Docs' });
    expect(byName.get('Pricing top')).toBeNull();
  });

  test('the shared default project has folders too, made when it is missing', async () => {
    const r = await api.post<Folder>('/projects/prj_00000000000000000000/folders', {
      name: 'Inbox',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect((await folders('prj_00000000000000000000')).map((f) => f.name)).toEqual(['Inbox']);
  });

  test.runIf(dialect === 'postgres')(
    'two renames to one name at once: the index keeps one',
    async () => {
      const a = await makeFolder('A');
      const b = await makeFolder('B');
      const answers = await Promise.all([
        api.patch<ErrorJson>(`/folders/${a.id}`, { name: 'Same' }),
        api.patch<ErrorJson>(`/folders/${b.id}`, { name: 'same' }),
      ]);
      expect(answers.map((r) => r.status).sort()).toEqual([200, 409]);
      const refused = answers.find((r) => r.status === 409);
      expect(refused?.body.error.details).toEqual({ field: 'name' });
      expect((await folders()).map((f) => f.name.toLowerCase()).sort()).toEqual(
        expect.arrayContaining(['same']),
      );
    },
  );
});
