import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { HttpResponse, http } from 'msw';
import { afterEach, expect, test } from 'vitest';
import type { UpdateArtifactRequest } from '../../api/dto.ts';
import { qk } from '../../api/keys.ts';
import i18n from '../../i18n.ts';
import { serveTags, tagCounts } from '../../test/library.ts';
import { renderRoute, setViewport } from '../../test/render.tsx';
import { reviewer, serveReview } from '../../test/review.ts';
import { API, apiError, server } from '../../test/server.ts';
import { fxShared, PERSONAL } from '../../test/spaces.ts';

const t = (key: string, o: Record<string, unknown> = {}) => i18n.t(key, o);
const TIMEOUT = { timeout: 5000 };

afterEach(() => localStorage.clear());

/** The accessible text of a menu item: its label, without the icon and the key hint. */
const labelOf = (item: HTMLElement) =>
  item.querySelector('span:not([aria-hidden])')?.textContent ?? item.textContent;

/** Serves the review of "Pricing" with `tags`; PATCH replaces them and records each body. */
function serveTagged(tags: string[], o: { refuse?: boolean } = {}) {
  const s = serveReview();
  s.artifact = { ...s.artifact, tags };
  const patches: UpdateArtifactRequest[] = [];
  server.use(
    http.patch(`${API}/artifacts/art_1`, async ({ request }) => {
      const body = (await request.json()) as UpdateArtifactRequest;
      patches.push(body);
      if (o.refuse) {
        return apiError(400, 'bad_request', 'Use at most 20 tags of 1 to 40 characters each.', {
          field: 'tags',
        });
      }
      s.artifact = { ...s.artifact, tags: [...(body.tags ?? [])].sort() };
      return HttpResponse.json(s.artifact);
    }),
  );
  return { s, patches };
}

async function openFromMenu(user: UserEvent): Promise<HTMLElement> {
  await user.click(await screen.findByRole('button', { name: 'More actions' }, TIMEOUT));
  const menu = await screen.findByRole('menu', {}, TIMEOUT);
  const item = within(menu)
    .getAllByRole('menuitem')
    .find((i) => labelOf(i) === 'Edit tags…');
  if (!item) throw new Error('No Edit tags… in the menu');
  await user.click(item);
  return screen.findByRole('dialog', { name: 'Edit tags' }, TIMEOUT);
}

/** The tags the dialog holds now, in order. */
const chips = (dialog: HTMLElement) => {
  const list = within(dialog).queryByRole('list', { name: t('web.tags.current') });
  return list
    ? within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent)
    : [];
};

test('the dialog adds tags as they are stored, removes them and saves the set', async () => {
  const { patches } = serveTagged(['beta', 'ux']);
  const { user, queryClient } = renderRoute('/a/art_1', { me: reviewer });
  await screen.findByTitle('Pricing, v3', {}, TIMEOUT);
  // Counts All artifacts showed, to see that saving refreshes them.
  queryClient.setQueryData(qk.tags({}), { items: [] });

  const dialog = await openFromMenu(user);
  expect(dialog).toHaveTextContent(t('web.tags.editDescription', { name: 'Pricing' }));
  expect(chips(dialog)).toEqual(['beta', 'ux']);
  const field = within(dialog).getByRole('combobox', { name: 'Add a tag' });
  expect(field).toHaveFocus();

  // Enter adds what was typed, as it will be stored.
  await user.type(field, '  New   IDEA {Enter}');
  expect(chips(dialog)).toEqual(['beta', 'ux', 'new idea']);
  expect(field).toHaveValue('');
  // A comma does too; a tag already there is not added twice.
  await user.type(field, 'UX,Đồ Án,');
  expect(chips(dialog)).toEqual(['beta', 'ux', 'new idea', 'đồ án']);

  await user.click(within(dialog).getByRole('button', { name: 'Remove beta' }));
  expect(chips(dialog)).toEqual(['ux', 'new idea', 'đồ án']);
  expect(field).toHaveFocus();

  // What is left in the field when saving counts too.
  await user.type(field, 'last');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(patches).toEqual([{ tags: ['ux', 'new idea', 'đồ án', 'last'] }]);
  expect(await screen.findByText(t('web.tags.saved'))).toBeInTheDocument();
  // The bar shows the new count; the lists and the tag counts are read again.
  expect(await screen.findByRole('button', { name: '4 tags' }, TIMEOUT)).toBeVisible();
  expect(queryClient.getQueryState(qk.tags({}))?.isInvalidated).toBe(true);
  await waitFor(() => expect(queryClient.isFetching()).toBe(0), TIMEOUT);
});

test('an empty tag, one over 40 characters and a 21st are refused before sending', async () => {
  const twenty = Array.from({ length: 20 }, (_, i) => `tag ${String(i).padStart(2, '0')}`);
  const { patches } = serveTagged(twenty.slice(0, 19));
  const { user } = renderRoute('/a/art_1', { me: reviewer });
  await screen.findByTitle('Pricing, v3', {}, TIMEOUT);
  const dialog = await openFromMenu(user);
  const field = within(dialog).getByRole('combobox', { name: 'Add a tag' });

  await user.type(field, '   {Enter}');
  expect(within(dialog).getByRole('alert')).toHaveTextContent(t('web.tags.errorEmpty'));
  expect(field).toHaveAttribute('aria-invalid', 'true');

  await user.clear(field);
  await user.type(field, `${'x'.repeat(41)}{Enter}`);
  expect(within(dialog).getByRole('alert')).toHaveTextContent(t('web.tags.errorLong', { max: 40 }));
  // 40 characters go in: the twentieth tag.
  await user.clear(field);
  await user.type(field, `${'x'.repeat(40)}{Enter}`);
  expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
  expect(chips(dialog)).toHaveLength(20);

  await user.type(field, 'one more{Enter}');
  expect(within(dialog).getByRole('alert')).toHaveTextContent(t('web.tags.errorMany', { max: 20 }));
  expect(field).toHaveValue('one more');
  // Saving with it still there is refused the same way, and sends nothing.
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  expect(within(dialog).getByRole('alert')).toHaveTextContent(t('web.tags.errorMany', { max: 20 }));
  expect(patches).toEqual([]);
});

test("the project's tags are suggested; arrows, Enter, a click and Escape work", async () => {
  const { patches } = serveTagged(['ux']);
  const requests = serveTags(() =>
    tagCounts(['design', 4], ['ux', 3], ['docs', 2], ['web design', 1]),
  );
  const { user } = renderRoute('/a/art_1', { me: reviewer });
  await screen.findByTitle('Pricing, v3', {}, TIMEOUT);
  const dialog = await openFromMenu(user);
  const field = within(dialog).getByRole('combobox', { name: 'Add a tag' });
  expect(field).toHaveAttribute('aria-expanded', 'false');

  await user.type(field, 'D');
  const list = await within(dialog).findByRole('listbox', { name: t('web.tags.suggestions') });
  expect(requests).toEqual(['?project_id=prj_2']);
  // Those that start with it first, then those that contain it; never one it has.
  expect(
    within(list)
      .getAllByRole('option')
      .map((o) => o.textContent),
  ).toEqual(['design', 'docs', 'web design']);
  expect(field).toHaveAttribute('aria-expanded', 'true');

  await user.keyboard('{ArrowDown}{ArrowDown}');
  const docs = within(list).getByRole('option', { name: 'docs' });
  expect(docs).toHaveAttribute('aria-selected', 'true');
  expect(field).toHaveAttribute('aria-activedescendant', docs.id);
  await user.keyboard('{Enter}');
  expect(chips(dialog)).toEqual(['ux', 'docs']);
  expect(field).toHaveValue('');

  await user.type(field, 'des');
  await user.click(within(dialog).getByRole('option', { name: 'web design' }));
  expect(chips(dialog)).toEqual(['ux', 'docs', 'web design']);
  expect(field).toHaveFocus();

  // Escape closes the list first, then the dialog, which changes nothing.
  await user.type(field, 'de');
  expect(within(dialog).getByRole('listbox')).toBeVisible();
  await user.keyboard('{Escape}');
  expect(within(dialog).queryByRole('listbox')).not.toBeInTheDocument();
  expect(screen.getByRole('dialog', { name: 'Edit tags' })).toBeVisible();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(patches).toEqual([]);
  expect(screen.getByRole('button', { name: '1 tag' })).toBeVisible();
});

test('a refusal shows in the dialog; Cancel changes nothing', async () => {
  const { patches } = serveTagged(['ux'], { refuse: true });
  const { user } = renderRoute('/a/art_1', { me: reviewer });
  await screen.findByTitle('Pricing, v3', {}, TIMEOUT);
  // The bar's tags open the editor too.
  await user.click(await screen.findByRole('button', { name: '1 tag' }, TIMEOUT));
  const dialog = await screen.findByRole('dialog', { name: 'Edit tags' }, TIMEOUT);
  await user.type(within(dialog).getByRole('combobox', { name: 'Add a tag' }), 'beta{Enter}');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  expect(await within(dialog).findByRole('alert')).toHaveTextContent(
    'Use at most 20 tags of 1 to 40 characters each.',
  );
  expect(patches).toEqual([{ tags: ['ux', 'beta'] }]);

  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(patches).toHaveLength(1);
  // Opened again, it starts from the artifact's tags.
  await user.click(screen.getByRole('button', { name: '1 tag' }));
  const again = await screen.findByRole('dialog', { name: 'Edit tags' }, TIMEOUT);
  expect(chips(again)).toEqual(['ux']);
});

test('without tags, an editor gets Add tags; saving unchanged sends nothing', async () => {
  const { patches } = serveTagged([]);
  const { user } = renderRoute('/a/art_1', { me: reviewer });
  await screen.findByTitle('Pricing, v3', {}, TIMEOUT);
  await user.click(await screen.findByRole('button', { name: 'Add tags' }, TIMEOUT));
  const dialog = await screen.findByRole('dialog', { name: 'Edit tags' }, TIMEOUT);
  expect(dialog).toHaveTextContent(t('web.tags.none'));
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(patches).toEqual([]);
});

test.each([
  ['editor', true, true],
  ['editor', false, false],
  ['viewer', false, false],
] as const)(
  'in personal mode, an %s with can_manage %s may edit the tags: %s',
  async (role, canManage, editable) => {
    const { s } = serveTagged(['beta', 'ux']);
    const project = fxShared(role, { id: 'prj_2', name: 'Launch site' });
    server.use(http.get(`${API}/projects/prj_2`, () => HttpResponse.json(project)));
    s.artifact = { ...s.artifact, can_manage: canManage };
    const { user } = renderRoute('/a/art_1', { me: reviewer, config: PERSONAL });
    await screen.findByTitle('Pricing, v3', {}, TIMEOUT);
    const breadcrumb = await screen.findByRole('navigation', { name: 'Breadcrumb' }, TIMEOUT);
    await within(breadcrumb).findByRole('link', { name: 'Launch site' }, TIMEOUT);

    await user.click(screen.getByRole('button', { name: 'More actions' }));
    const menu = await screen.findByRole('menu', {}, TIMEOUT);
    expect(within(menu).getAllByRole('menuitem').map(labelOf).includes('Edit tags…')).toBe(
      editable,
    );
    await user.keyboard('{Escape}');

    // The tags show either way; only an editor's open the editor.
    await user.click(screen.getByRole('button', { name: '2 tags' }));
    if (editable) {
      expect(await screen.findByRole('dialog', { name: 'Edit tags' }, TIMEOUT)).toBeVisible();
    } else {
      const panel = await screen.findByRole('dialog', { name: 'Tags' }, TIMEOUT);
      expect(
        within(panel)
          .getAllByRole('listitem')
          .map((i) => i.textContent),
      ).toEqual(['beta', 'ux']);
      expect(within(panel).queryByRole('button')).not.toBeInTheDocument();
    }
  },
);

test('a viewer sees nothing of tags an artifact does not have', async () => {
  const { s } = serveTagged([]);
  const project = fxShared('viewer', { id: 'prj_2', name: 'Launch site' });
  server.use(http.get(`${API}/projects/prj_2`, () => HttpResponse.json(project)));
  s.artifact = { ...s.artifact, can_manage: false };
  renderRoute('/a/art_1', { me: reviewer, config: PERSONAL });
  await screen.findByTitle('Pricing, v3', {}, TIMEOUT);
  const breadcrumb = await screen.findByRole('navigation', { name: 'Breadcrumb' }, TIMEOUT);
  await within(breadcrumb).findByRole('link', { name: 'Launch site' }, TIMEOUT);
  expect(screen.queryByRole('button', { name: /tag/i })).not.toBeInTheDocument();
});

test('on a phone the tags stay in the bar', async () => {
  setViewport(360);
  serveTagged(['beta', 'ux']);
  renderRoute('/a/art_1', { me: reviewer });
  await screen.findByTitle('Pricing, v3', {}, TIMEOUT);
  expect(await screen.findByRole('button', { name: '2 tags' }, TIMEOUT)).toBeVisible();
});

test('what stays in the field after a refusal goes in tag by tag, not as one tag', async () => {
  const nineteen = Array.from({ length: 19 }, (_, i) => `tag ${String(i).padStart(2, '0')}`);
  const { patches } = serveTagged(nineteen);
  const { user, queryClient } = renderRoute('/a/art_1', { me: reviewer });
  await screen.findByTitle('Pricing, v3', {}, TIMEOUT);
  const dialog = await openFromMenu(user);
  const field = within(dialog).getByRole('combobox', { name: 'Add a tag' });

  // Pasted: the 20th goes in, the rest waits in the field.
  await user.click(field);
  await user.paste('a, b, c,');
  expect(chips(dialog)).toContain('a');
  expect(field).toHaveValue('b, c');

  // Room for two more: Enter adds each, not "b, c".
  await user.click(within(dialog).getByRole('button', { name: 'Remove tag 00' }));
  await user.click(within(dialog).getByRole('button', { name: 'Remove tag 01' }));
  await user.type(field, '{Enter}');
  expect(chips(dialog)).toEqual(expect.arrayContaining(['a', 'b', 'c']));
  expect(chips(dialog)).not.toContain('b, c');
  expect(field).toHaveValue('');

  // Save does the same with what is left in the field.
  await user.click(within(dialog).getByRole('button', { name: 'Remove tag 02' }));
  await user.click(within(dialog).getByRole('button', { name: 'Remove tag 03' }));
  await user.type(field, 'd, e');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(patches).toHaveLength(1));
  expect(patches[0]?.tags).toEqual(expect.arrayContaining(['a', 'b', 'c', 'd', 'e']));
  expect(patches[0]?.tags).not.toContain('d, e');
  await waitFor(() => expect(queryClient.isFetching()).toBe(0), TIMEOUT);
});

test('Enter and the arrows leave an input method alone while it composes', async () => {
  serveTagged([]);
  const { user } = renderRoute('/a/art_1', { me: reviewer });
  await screen.findByTitle('Pricing, v3', {}, TIMEOUT);
  const dialog = await openFromMenu(user);
  const field = within(dialog).getByRole('combobox', { name: 'Add a tag' });

  await user.type(field, '태그');
  // The keydown an IME sends when Enter confirms what it composes.
  const composing = new KeyboardEvent('keydown', {
    key: 'Enter',
    bubbles: true,
    cancelable: true,
    isComposing: true,
  });
  field.dispatchEvent(composing);
  expect(composing.defaultPrevented).toBe(false);
  expect(chips(dialog)).toEqual([]);
  expect(field).toHaveValue('태그');

  // Once composed, Enter adds it.
  await user.type(field, '{Enter}');
  expect(chips(dialog)).toEqual(['태그']);
});
