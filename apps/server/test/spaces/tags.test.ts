import { ArtifactList, type TagCount, TagList } from '@pinwall/shared';
import { afterEach, describe, expect, test } from 'vitest';
import type { Visibility } from '../../src/config/types.ts';
import type { TestContext } from '../helpers/context.ts';
import { dialects } from '../helpers/db.ts';
import { restClient } from '../helpers/rest.ts';
import {
  MODES,
  type Person,
  type SpacesFixture,
  sameAnswer,
  spacesContext,
  spacesFixture,
  type Who,
} from './fixture.ts';

const UNKNOWN_PROJECT = `prj_${'z'.repeat(20)}`;

describe.each(dialects)('tag counts in spaces on %s', (dialect) => {
  let ctx: TestContext;
  afterEach(() => ctx?.close());

  const api = (person: Person) => restClient(ctx, person.cookie);

  /**
   * The fixture with tags: p (A's, in P) "plan" and "shared", e (E's, in P) "plan" and "draft",
   * and q (A's, in Q) "plan" and "secret".
   */
  async function setUp(mode: Visibility, env: Record<string, string> = {}): Promise<SpacesFixture> {
    ctx = await spacesContext(dialect, mode, env);
    const fx = await spacesFixture(ctx);
    const tagged: [string, string[]][] = [
      [fx.ids.p, ['Plan', 'Shared']],
      [fx.ids.e, ['plan', 'draft']],
      [fx.ids.q, ['plan', 'secret']],
    ];
    for (const [id, tags] of tagged) {
      const r = await api(fx.people.A).patch(`/artifacts/${id}`, { tags });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    }
    return fx;
  }

  const pairs = (items: TagCount[]) => items.map((i) => [i.tag, i.artifact_count]);

  async function tagsOf(person: Person, query = ''): Promise<TagCount[]> {
    const r = await api(person).get(`/tags${query}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return TagList.parse(r.body).items;
  }

  /** Each count equals what `person` gets from the artifact list filtered by that tag. */
  async function expectListed(person: Person, query: string, items: TagCount[]) {
    for (const item of items) {
      const r = await api(person).get(`/artifacts?${query}&tag=${encodeURIComponent(item.tag)}`);
      expect(r.status).toBe(200);
      expect(ArtifactList.parse(r.body).items.length, item.tag).toBe(item.artifact_count);
    }
  }

  const ALL = [
    ['plan', 3],
    ['draft', 1],
    ['secret', 1],
    ['shared', 1],
  ];
  const IN_P = [
    ['plan', 2],
    ['draft', 1],
    ['shared', 1],
  ];

  test.each(MODES)('each person counts only the artifacts they see (%s)', async (mode) => {
    const fx = await setUp(mode);
    const personal = mode === 'personal';
    const expected: Record<Who, (string | number)[][]> = personal
      ? { A: ALL, E: IN_P, V: IN_P, S: [], X: [] }
      : { A: ALL, E: ALL, V: ALL, S: ALL, X: ALL };
    for (const who of ['A', 'E', 'V', 'S', 'X'] as const) {
      const person = fx.people[who];
      const items = await tagsOf(person);
      expect(pairs(items), `${who} in ${mode} mode`).toEqual(expected[who]);
      await expectListed(person, '', items);
    }
  });

  test.each(MODES)(
    'a project the person does not see answers as one that does not exist (%s)',
    async (mode) => {
      const fx = await setUp(mode);
      const personal = mode === 'personal';
      for (const who of ['A', 'E', 'V', 'S', 'X'] as const) {
        const as = api(fx.people[who]);
        const r = await as.get(`/tags?project_id=${fx.ids.P}`);
        const sees = !personal || who === 'A' || who === 'E' || who === 'V';
        expect(r.status, `${who} in ${mode} mode`).toBe(sees ? 200 : 404);
        if (sees) {
          expect(pairs(TagList.parse(r.body).items)).toEqual(IN_P);
        } else {
          sameAnswer(r, await as.get(`/tags?project_id=${UNKNOWN_PROJECT}`));
        }
        // Q is shared with nobody.
        const q = await as.get(`/tags?project_id=${fx.ids.Q}`);
        expect(q.status, `${who} reads Q in ${mode} mode`).toBe(
          !personal || who === 'A' ? 200 : 404,
        );
      }
    },
  );

  test('everyone counts the tags of a project visible to everyone', async () => {
    const fx = await setUp('personal', { PINWALL_EVERYONE_PROJECTS: 'true' });
    const { A, S } = fx.people;
    expect(await tagsOf(S)).toEqual([]);
    expect(
      (await api(A).patch(`/projects/${fx.ids.P}`, { visible_to_everyone: true })).status,
    ).toBe(200);

    expect(pairs(await tagsOf(S))).toEqual(IN_P);
    expect(pairs(await tagsOf(S, `?project_id=${fx.ids.P}`))).toEqual(IN_P);
    await expectListed(S, '', await tagsOf(S));
    // Q stays A's alone.
    expect((await api(S).get(`/tags?project_id=${fx.ids.Q}`)).status).toBe(404);
  });
});
