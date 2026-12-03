import { ArtifactList, type Folder, TAG_LIST_MAX, type TagCount, TagList } from '@pinwall/shared';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { UserRow } from '../../src/db/schema.ts';
import { createProject, updateProject } from '../../src/domain/projects.ts';
import { SYSTEM_SCOPE } from '../../src/domain/spaces.ts';
import { FixedClock } from '../../src/lib/clock.ts';
import { t } from '../../src/lib/i18n.ts';
import { createSignedInUser } from '../helpers/auth.ts';
import { createTestContext, type TestContext } from '../helpers/context.ts';
import { dialects } from '../helpers/db.ts';
import { publishFiles } from '../helpers/publish.ts';
import { type ErrorJson, restClient } from '../helpers/rest.ts';

const T = Date.UTC(2026, 11, 3);
const PAGE = { 'index.html': '<!doctype html><h1>Hello</h1>' };

describe.each(dialects)('tag counts over REST on %s', (dialect) => {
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
  afterEach(() => ctx.close());

  const publish = (tags: string[], o: { projectId?: string; folder?: string } = {}) =>
    publishFiles(ctx, member.user, PAGE, {
      kind: 'new_artifact',
      projectId: o.projectId ?? projectId,
      name: null,
      tags,
      ...(o.folder === undefined ? {} : { folder: o.folder }),
    });

  const tags = async (query = ''): Promise<TagCount[]> => {
    const r = await api.get(`/tags${query}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.headers.get('cache-control')).toBe('no-store');
    return TagList.parse(r.body).items;
  };

  /** `[tag, count]` pairs, for short expectations. */
  const pairs = (items: TagCount[]) => items.map((i) => [i.tag, i.artifact_count]);

  /** How many artifacts `GET /artifacts` lists with `query` and the tag. */
  const listedWith = async (query: string, tag: string): Promise<number> => {
    const r = await api.get(`/artifacts?${query}&tag=${encodeURIComponent(tag)}&limit=100`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return ArtifactList.parse(r.body).items.length;
  };

  test('counts each tag, the most used first, then by tag', async () => {
    await publish(['UX', 'Review']);
    await publish(['ux', 'đồ án']);
    await publish(['ux', 'review', 'Beta']);
    await publish([]);

    const items = await tags(`?project_id=${projectId}`);
    expect(pairs(items)).toEqual([
      ['ux', 3],
      ['review', 2],
      ['beta', 1],
      ['đồ án', 1],
    ]);
    // Each count is what the artifact list filtered by that tag holds.
    for (const item of items) {
      expect(await listedWith(`project_id=${projectId}`, item.tag), item.tag).toBe(
        item.artifact_count,
      );
    }
  });

  test('ties go by UTF-16 code unit, whatever the database collates by', async () => {
    // By code point U+FB00 (ﬀ) comes before U+1F600 (😀); by code unit, a surrogate (U+D83D) first.
    await publish(['ﬀ', '😀', 'Zeta', 'alpha', 'Émile', 'b']);
    expect((await tags()).map((i) => i.tag)).toEqual(['alpha', 'b', 'zeta', 'émile', '😀', 'ﬀ']);
  });

  test('without project_id, artifacts of archived projects are left out', async () => {
    const other = (await createProject(ctx.deps, member.user, { name: 'Cũ' })).id;
    await publish(['shared']);
    await publish(['shared', 'old'], { projectId: other });
    await updateProject(ctx.deps, SYSTEM_SCOPE, other, { archived: true });

    expect(pairs(await tags())).toEqual([['shared', 1]]);
    expect(await listedWith('', 'old')).toBe(0);
    // Asked for by name, the archived project still counts.
    expect(pairs(await tags(`?project_id=${other}`))).toEqual([
      ['old', 1],
      ['shared', 1],
    ]);
  });

  test('folder_id counts one folder, and none the top of the project', async () => {
    await publish(['spec', 'ui'], { folder: 'Docs' });
    await publish(['spec'], { folder: 'Docs' });
    await publish(['ui'], { folder: 'Mockups' });
    await publish(['ui', 'top']);
    const folders = await api.get<{ items: Folder[] }>(`/projects/${projectId}/folders`);
    const docs = folders.body.items.find((f) => f.name === 'Docs');
    if (docs === undefined) throw new Error('no folder Docs');

    const inDocs = `project_id=${projectId}&folder_id=${docs.id}`;
    expect(pairs(await tags(`?${inDocs}`))).toEqual([
      ['spec', 2],
      ['ui', 1],
    ]);
    const atTop = `project_id=${projectId}&folder_id=none`;
    expect(pairs(await tags(`?${atTop}`))).toEqual([
      ['top', 1],
      ['ui', 1],
    ]);
    for (const query of [inDocs, atTop]) {
      for (const item of await tags(`?${query}`)) {
        expect(await listedWith(query, item.tag), `${query} ${item.tag}`).toBe(item.artifact_count);
      }
    }
    // The whole project, folders and top together.
    expect(pairs(await tags(`?project_id=${projectId}`))).toEqual([
      ['ui', 3],
      ['spec', 2],
      ['top', 1],
    ]);
    // A folder that does not exist counts nothing, as it lists nothing.
    expect(await tags(`?project_id=${projectId}&folder_id=fld_${'z'.repeat(20)}`)).toEqual([]);
  });

  test('folder_id is only taken with project_id', async () => {
    const r = await api.get<ErrorJson>('/tags?folder_id=none');
    expect(r.status).toBe(400);
    expect(r.body.error).toMatchObject({
      code: 'bad_request',
      message: t('error.validation'),
      details: { issues: [{ path: 'folder_id' }] },
    });
  });

  test('a project that does not exist is 404, as for its artifacts', async () => {
    const missing = `prj_${'z'.repeat(20)}`;
    const r = await api.get<ErrorJson>(`/tags?project_id=${missing}`);
    expect(r.status).toBe(404);
    expect(r.body.error.message).toBe(t('project.notFound'));
    const listed = await api.get<ErrorJson>(`/artifacts?project_id=${missing}`);
    expect(r.body.error).toEqual(listed.body.error);
  });

  test(`at most ${TAG_LIST_MAX} tags, the most used kept`, async () => {
    // 112 tags: "common" on all six artifacts, "pair n" on two each, the rest on one each.
    const single = (a: number, i: number) => `t${String(a * 20 + i).padStart(3, '0')}`;
    for (let a = 0; a < 6; a += 1) {
      const own = Array.from({ length: 17 }, (_, i) => single(a, i));
      await publish(['common', `pair ${Math.floor(a / 2)}`, `extra ${a}`, ...own]);
    }
    const items = await tags();
    expect(items).toHaveLength(TAG_LIST_MAX);
    expect(pairs(items.slice(0, 4))).toEqual([
      ['common', 6],
      ['pair 0', 2],
      ['pair 1', 2],
      ['pair 2', 2],
    ]);
    // Then those on one artifact each, by tag: "extra 0" to "extra 5", then t000 on, cut at t104.
    expect(items[4]?.tag).toBe('extra 0');
    expect(items.at(-1)).toEqual({ tag: single(5, 4), artifact_count: 1 });
  });

  test('signed out, it is 401', async () => {
    const r = await ctx.request('/api/v1/tags');
    expect(r.status).toBe(401);
  });
});
