import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { type Api, publishSite, setupAndSignIn } from './support/node-api.ts';
import { type RunningPinwall, startPinwall } from './support/pinwall-server.ts';

/*
 * Tags in the web app, walked in a browser against a server of its own: an agent publishes with
 * tags, the cards show them, the project filters by one (an artifact inside a folder too), the
 * review page edits them, and the filter's counts follow.
 */

const PORT = Number(process.env.PINWALL_E2E_TAGS_PORT ?? 18089);
const ORIGIN = `http://localhost:${PORT}`;
const PASSWORD = 'correct horse battery staple';
const PROJECT = 'Tags walk';
const FOLDER = 'Design docs';

test.use({ baseURL: ORIGIN });
test.describe.configure({ mode: 'serial' });

let pinwall: RunningPinwall | undefined;
let api: Api;

test.beforeAll(async () => {
  pinwall = await startPinwall({ port: PORT });
  api = await setupAndSignIn(pinwall.origin, pinwall.setupUrl, PASSWORD);
});

test.afterAll(async () => {
  await pinwall?.stop();
});

/** The WCAG 2.1 A and AA violations on the page now: the rule and the elements. */
async function violations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return results.violations.map((v) => ({
    id: v.id,
    targets: v.nodes.map((n) => n.target.join(' ')),
  }));
}

/** Waits for the open dialog to finish fading in: until then its text is paler than it will be. */
const dialogShown = (page: Page) =>
  page.evaluate(() => {
    const overlay = document.querySelector('[role="dialog"]')?.parentElement;
    const animations = overlay?.getAnimations({ subtree: true }) ?? [];
    return Promise.all(animations.map((animation) => animation.finished.catch(() => null)));
  });

/** How far the page is wider than the window: 0 when nothing scrolls sideways. */
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

const page = (title: string) => `<!doctype html><title>${title}</title><h1>${title}</h1>`;

test('publish with tags, filter a project by one, edit them on the review page', async ({
  page: browser,
  context,
}) => {
  const [name = '', value = ''] = api.cookie.split('=');
  await context.addCookies([{ name, value, url: ORIGIN }]);

  // A project with three pages, published as an agent does: tags as given, stored lower case.
  const made = await api.call<{ id: string }>('POST', '/api/v1/projects', { name: PROJECT });
  expect(made.status).toBe(201);
  const projectId = made.json.id;
  await publishSite(
    api,
    { 'index.html': page('Top page') },
    {
      project_id: projectId,
      tags: ['Review', 'UX'],
    },
  );
  const filed = await publishSite(
    api,
    { 'index.html': page('Filed page') },
    {
      project_id: projectId,
      folder: FOLDER,
      tags: ['review'],
    },
  );
  await publishSite(api, { 'index.html': page('Untagged page') }, { project_id: projectId });

  // The cards show the tags, and the row counts them.
  await browser.goto(`/projects/${projectId}`);
  await expect(browser.getByRole('heading', { level: 1, name: PROJECT })).toBeVisible();
  const row = browser.getByRole('radiogroup', { name: 'Filter by tag' });
  await expect(row.getByRole('radio')).toHaveText(['All', 'review2', 'ux1']);
  const top = browser.getByRole('link', { name: /^Top page/ });
  await expect(top).toContainText('review');
  await expect(top).toContainText('ux');
  expect(await violations(browser)).toEqual([]);

  // One tag gathers the project's artifacts that carry it, the one in a folder too.
  await row.getByRole('radio', { name: 'review (2)' }).click();
  await expect(browser).toHaveURL(new RegExp(`/projects/${projectId}\\?tag=review$`));
  const tagged = browser.getByRole('list', { name: 'Artifacts tagged “review”' });
  await expect(tagged.getByRole('link')).toHaveCount(2);
  await expect(browser.getByRole('list', { name: 'Folders' })).toHaveCount(0);
  await expect(tagged.getByRole('link', { name: /^Filed page/ })).toContainText(
    `${PROJECT} / ${FOLDER}`,
  );
  expect(await violations(browser)).toEqual([]);
  // A reload keeps the filter.
  await browser.reload();
  await expect(tagged.getByRole('link')).toHaveCount(2);

  // On the review page, the bar counts the tags and opens the editor.
  await tagged.getByRole('link', { name: /^Filed page/ }).click();
  await expect(browser).toHaveURL(new RegExp(`/a/${filed.artifact_id}`));
  await browser.getByRole('button', { name: '1 tag' }).click();
  const dialog = browser.getByRole('dialog', { name: 'Edit tags' });
  const field = dialog.getByRole('combobox', { name: 'Add a tag' });
  await expect(field).toBeFocused();
  // The project's tags are suggested as one types.
  await field.fill('u');
  await expect(dialog.getByRole('option', { name: 'ux' })).toBeVisible();
  await dialogShown(browser);
  expect(await violations(browser)).toEqual([]);
  await field.press('ArrowDown');
  await field.press('Enter');
  await field.fill('  Final   Copy ');
  await field.press('Enter');
  await dialog.getByRole('button', { name: 'Remove review' }).click();
  await expect(dialog.getByRole('list', { name: 'Tags of this artifact' })).toHaveText(
    /^ux.*final copy/,
  );
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(browser.getByText('Tags saved')).toBeVisible();
  await expect(browser.getByRole('button', { name: '2 tags' })).toBeVisible();

  // Back on the project, the counts follow.
  await browser
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: PROJECT })
    .click();
  await expect(row.getByRole('radio')).toHaveText(['All', 'ux2', 'final copy1', 'review1']);
  await row.getByRole('radio', { name: 'ux (2)' }).click();
  await expect(
    browser.getByRole('list', { name: 'Artifacts tagged “ux”' }).getByRole('link'),
  ).toHaveCount(2);

  // On a phone, neither the row nor the review page scrolls the page sideways, once the page
  // has taken the phone's layout.
  await browser.setViewportSize({ width: 390, height: 844 });
  await expect(row).toBeVisible();
  await expect.poll(() => sideways(browser)).toBe(0);
  await browser.goto(`/a/${filed.artifact_id}`);
  await expect(browser.getByRole('button', { name: '2 tags' })).toBeVisible();
  await expect.poll(() => sideways(browser)).toBe(0);

  const listed = await api.call<{ tags: string[] }>(
    'GET',
    `/api/v1/artifacts/${filed.artifact_id}`,
  );
  expect(listed.json.tags).toEqual(['final copy', 'ux']);
});
