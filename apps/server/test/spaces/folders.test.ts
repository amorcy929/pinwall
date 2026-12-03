import { type ArtifactSummary, type Folder, FolderList } from '@pinwall/shared';
import { afterEach, describe, expect, test } from 'vitest';
import type { Visibility } from '../../src/config/types.ts';
import { createFolder } from '../../src/domain/folders.ts';
import { scopeForUser } from '../../src/domain/spaces.ts';
import { t } from '../../src/lib/i18n.ts';
import type { TestContext } from '../helpers/context.ts';
import { dialects } from '../helpers/db.ts';
import { strayFolders } from '../helpers/folders.ts';
import { type ErrorJson, type Reply, restClient } from '../helpers/rest.ts';
import {
  MODES,
  type Person,
  type SpacesFixture,
  sameAnswer,
  spacesContext,
  spacesFixture,
  type Who,
} from './fixture.ts';

const UNKNOWN_FOLDER = `fld_${'z'.repeat(20)}`;
const UNKNOWN_PROJECT = `prj_${'z'.repeat(20)}`;

describe.each(dialects)('folders in spaces on %s', (dialect) => {
  let ctx: TestContext;
  afterEach(async () => {
    if (ctx !== undefined) expect(await strayFolders(ctx)).toEqual([]);
    await ctx?.close();
  });

  const api = (person: Person) => restClient(ctx, person.cookie);

  /** The fixture, and a folder "Shared" A made in P. */
  async function setUp(mode: Visibility, env: Record<string, string> = {}) {
    ctx = await spacesContext(dialect, mode, env);
    const fx = await spacesFixture(ctx);
    const folder = await createFolder(
      ctx.deps,
      scopeForUser(ctx.deps, fx.people.A.user),
      fx.ids.P,
      'Shared',
    );
    return { fx, folder };
  }

  /**
   * `who` sends `send` with the fixture's project and folder; a 404 must equal what the same
   * request of an unknown project and folder answers, and a personal-mode 403 says `role`.
   */
  async function expectAnswer(
    fx: SpacesFixture,
    mode: Visibility,
    who: Who,
    send: (as: ReturnType<typeof api>, ids: { project: string; folder: string }) => Promise<Reply>,
    ids: { project: string; folder: string },
    status: number,
  ) {
    const as = api(fx.people[who]);
    const r = await send(as, ids);
    expect(r.status, `${who} in ${mode} mode: ${JSON.stringify(r.body)}`).toBe(status);
    if (status === 404) {
      sameAnswer(r, await send(as, { project: UNKNOWN_PROJECT, folder: UNKNOWN_FOLDER }));
    }
    if (status === 403) {
      expect((r.body as ErrorJson).error).toMatchObject({
        message: t('spaces.role.manageFolders'),
        details: { reason: 'role' },
      });
    }
  }

  test.each(MODES)('who may list, make, rename and delete folders (%s)', async (mode) => {
    const { fx, folder } = await setUp(mode);
    const personal = mode === 'personal';
    const ids = { project: fx.ids.P, folder: folder.id };
    const list = (as: ReturnType<typeof api>, i: typeof ids) =>
      as.get(`/projects/${i.project}/folders`);

    for (const who of ['A', 'E', 'V'] as const) await expectAnswer(fx, mode, who, list, ids, 200);
    for (const who of ['S', 'X'] as const) {
      await expectAnswer(fx, mode, who, list, ids, personal ? 404 : 200);
    }

    // Each write as each person, on a folder of their own where it succeeds.
    for (const who of ['V', 'S', 'X', 'E', 'A'] as const) {
      const allowed = !personal || who === 'A' || who === 'E';
      const refused = who === 'V' ? 403 : 404;
      const status = (ok: number) => (allowed ? ok : refused);
      const made = await api(fx.people[who]).post<Folder>(`/projects/${fx.ids.P}/folders`, {
        name: `By ${who}`,
      });
      expect(made.status, `${who} makes, in ${mode} mode`).toBe(status(201));
      if (!allowed) {
        const make = (as: ReturnType<typeof api>, i: typeof ids) =>
          as.post(`/projects/${i.project}/folders`, { name: `By ${who}` });
        await expectAnswer(fx, mode, who, make, ids, refused);
      }
      const rename = (as: ReturnType<typeof api>, i: typeof ids) =>
        as.patch(`/folders/${i.folder}`, { name: `Renamed by ${who}` });
      await expectAnswer(fx, mode, who, rename, ids, status(200));
      const target = allowed ? { ...ids, folder: made.body.id } : ids;
      const remove = (as: ReturnType<typeof api>, i: typeof ids) => as.del(`/folders/${i.folder}`);
      await expectAnswer(fx, mode, who, remove, target, status(204));
    }
  });

  test.each(MODES)('who may put an artifact in a folder (%s)', async (mode) => {
    const { fx, folder } = await setUp(mode);
    const personal = mode === 'personal';
    const move = (artifact: string) => (as: ReturnType<typeof api>, i: { folder: string }) =>
      as.patch<ArtifactSummary>(`/artifacts/${artifact}`, { folder_id: i.folder });
    const ids = { project: fx.ids.P, folder: folder.id };

    // An editor files their own artifact, not the owner's; a viewer neither.
    const own = await move(fx.ids.e)(api(fx.people.E), ids);
    expect(own.status, JSON.stringify(own.body)).toBe(200);
    expect(own.body.folder).toEqual({ id: folder.id, name: 'Shared' });
    const others = await move(fx.ids.p)(api(fx.people.E), ids);
    expect(others.status).toBe(personal ? 403 : 200);
    const viewer = await move(fx.ids.p)(api(fx.people.V), ids);
    expect(viewer.status).toBe(personal ? 403 : 200);
    if (personal) {
      for (const r of [others, viewer]) {
        expect((r.body as unknown as ErrorJson).error).toMatchObject({
          message: t('spaces.role.editArtifact'),
          details: { reason: 'role' },
        });
      }
      const stranger = await move(fx.ids.p)(api(fx.people.S), ids);
      expect(stranger.status).toBe(404);
    }
    const owner = await move(fx.ids.p)(api(fx.people.A), { folder: UNKNOWN_FOLDER });
    expect(owner.status).toBe(404);
  });

  test('everyone sees the folders of a project visible to everyone, and cannot change them', async () => {
    const { fx, folder } = await setUp('personal', { PINWALL_EVERYONE_PROJECTS: 'true' });
    const { A, S } = fx.people;
    expect(
      (await api(A).patch(`/projects/${fx.ids.P}`, { visible_to_everyone: true })).status,
    ).toBe(200);

    const listed = await api(S).get(`/projects/${fx.ids.P}/folders`);
    expect(listed.status).toBe(200);
    expect(FolderList.parse(listed.body).items.map((f) => f.name)).toEqual(['Shared']);
    const inFolder = await api(S).get(`/artifacts?project_id=${fx.ids.P}&folder_id=${folder.id}`);
    expect(inFolder.status).toBe(200);

    const refused = [
      await api(S).post<ErrorJson>(`/projects/${fx.ids.P}/folders`, { name: 'Mine' }),
      await api(S).patch<ErrorJson>(`/folders/${folder.id}`, { name: 'Mine' }),
      await api(S).del<ErrorJson>(`/folders/${folder.id}`),
    ];
    for (const r of refused) {
      expect(r.status).toBe(403);
      expect(r.body.error.details).toEqual({ reason: 'role' });
    }
  });

  test("a folder of another person's project lists nothing and cannot be filed into", async () => {
    const { fx, folder } = await setUp('personal');
    const { S } = fx.people;
    const listed = await api(S).get<{ items: unknown[] }>(`/artifacts?folder_id=${folder.id}`);
    expect(listed.status).toBe(200);
    expect(listed.body.items).toEqual([]);

    // S's own artifact cannot go into A's folder: it answers as a folder that does not exist.
    const mine = await api(S).post<{ id: string }>('/projects', { name: 'Mine' });
    const published = await api(S).post<{ artifact_id: string }>('/publish/inline', {
      target: { project_id: mine.body.id },
      files: [{ path: 'index.html', content: '<h1>Mine</h1>' }],
    });
    expect(published.status).toBe(201);
    const filed = await api(S).patch(`/artifacts/${published.body.artifact_id}`, {
      folder_id: folder.id,
    });
    const unknown = await api(S).patch(`/artifacts/${published.body.artifact_id}`, {
      folder_id: UNKNOWN_FOLDER,
    });
    expect(filed.status).toBe(404);
    sameAnswer(filed, unknown);
  });
});
