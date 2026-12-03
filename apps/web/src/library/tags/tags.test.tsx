import { screen, within } from '@testing-library/react';
import { HttpResponse } from 'msw';
import { afterEach, expect, test } from 'vitest';
import { fx } from '../../test/fixtures.ts';
import { artifactLink, serveArtifacts, serveSidebar } from '../../test/library.ts';
import { renderRoute } from '../../test/render.tsx';

const TIMEOUT = { timeout: 5000 };
const me = fx.me({ id: 'usr_1' });
const launchSite = fx.project({ id: 'prj_2', name: 'Launch site' });

afterEach(() => localStorage.clear());

const pricing = fx.artifact({
  id: 'art_1',
  name: 'Pricing',
  project_id: 'prj_2',
  tags: ['beta', 'design', 'review', 'đồ án'],
});
const roadmap = fx.artifact({ id: 'art_2', name: 'Roadmap', project_id: 'prj_2', tags: ['ux'] });
const notes = fx.artifact({ id: 'art_3', name: 'Notes', project_id: 'prj_2' });

test('cards and rows show the first three tags, then how many more', async () => {
  serveSidebar({ projects: [launchSite] });
  serveArtifacts(() => HttpResponse.json(fx.page([pricing, roadmap, notes])));
  const { user } = renderRoute('/', { me });

  for (const view of ['Grid', 'List'] as const) {
    if (view === 'List') await user.click(await screen.findByRole('radio', { name: 'List' }));
    const card = await screen.findByRole('link', { name: artifactLink('Pricing') }, TIMEOUT);
    for (const tag of ['beta', 'design', 'review']) {
      expect(within(card).getByText(tag), `${tag} in ${view}`).toBeVisible();
    }
    expect(within(card).getByText('+1')).toBeVisible();
    expect(within(card).queryByText('đồ án')).not.toBeInTheDocument();
    // Every tag is in the link's name and in the title over the chips.
    expect(card).toHaveAccessibleName(/ Tags: beta, design, review, đồ án$/);
    expect(within(card).getByTitle('beta, design, review, đồ án')).toBeInTheDocument();

    const one = screen.getByRole('link', { name: artifactLink('Roadmap') });
    expect(within(one).getByText('ux')).toBeVisible();
    expect(within(one).queryByText(/^\+/)).not.toBeInTheDocument();
    // Without tags, nothing.
    const none = screen.getByRole('link', { name: artifactLink('Notes') });
    expect(none).not.toHaveAccessibleName(/Tags/);
  }
});
