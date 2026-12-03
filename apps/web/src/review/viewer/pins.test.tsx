import type { ViewerToPageMessage } from '@pinwall/shared/protocol';
import { screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { simFrame } from '../../test/annotator-sim.ts';
import { renderRoute, setViewport } from '../../test/render.tsx';
import { quoteOf, reviewer, serveReview, threadOn } from '../../test/review.ts';

/*
 * #12: on a computer the pins follow the comment panel. Closed, the page is clean; open, the
 * pins of the chosen filter show. Comment mode shows them too, and a comment being written keeps
 * its own pin. A phone's comments are a sheet over the page, so its pins stay.
 */

const frameOf = async (n: number) =>
  (await screen.findByTitle(`Pricing, v${n}`)) as HTMLIFrameElement;

/** The ids of the pins the viewer last asked the page to show. */
function shownPins(messages: ViewerToPageMessage[]): string[] | undefined {
  const shows = messages.filter(
    (m): m is Extract<ViewerToPageMessage, { type: 'show-anchors' }> => m.type === 'show-anchors',
  );
  return shows.at(-1)?.anchors.map((a) => a.id);
}

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

const commentsToggle = () => screen.getByRole('button', { name: /^Comments/ });

test('on a computer the pins follow the comment panel, and comment mode shows them', async () => {
  serveReview({ versions: [1], threads: [threadOn(1, { id: 't1' }), threadOn(1, { id: 't2' })] });
  const { user } = renderRoute('/a/art_1', { me: reviewer });
  const top = simFrame((await frameOf(1)).contentWindow as Window);
  top.ready();
  await screen.findByRole('article', { name: 'Comment 1 by Ada' });
  await waitFor(() => expect(shownPins(top.received())).toEqual(['t1', 't2']));

  // Closing the panel leaves the page clean.
  await user.click(commentsToggle());
  expect(commentsToggle()).toHaveAttribute('aria-pressed', 'false');
  await waitFor(() => expect(shownPins(top.received())).toEqual([]));

  // Comment mode shows where comments already are, while it is on.
  await user.keyboard('c');
  await waitFor(() => expect(shownPins(top.received())).toEqual(['t1', 't2']));
  await user.keyboard('{Escape}');
  await waitFor(() => expect(shownPins(top.received())).toEqual([]));

  // Opening the panel brings back the pins of the chosen filter.
  await user.click(commentsToggle());
  await waitFor(() => expect(shownPins(top.received())).toEqual(['t1', 't2']));
});

test('with the panel closed, a comment being written keeps its pin', async () => {
  serveReview({ versions: [1], threads: [threadOn(1, { id: 't1' })] });
  const { user } = renderRoute('/a/art_1', { me: reviewer });
  const top = simFrame((await frameOf(1)).contentWindow as Window);
  top.ready();
  await screen.findByRole('article', { name: 'Comment 1 by Ada' });
  await user.click(commentsToggle());
  await waitFor(() => expect(shownPins(top.received())).toEqual([]));

  await user.keyboard('c');
  top.picked(quoteOf('Pricing'), { x: 100, y: 50 });
  await user.type(await screen.findByRole('textbox', { name: 'Comment' }), 'Fix');
  await waitFor(() => expect(shownPins(top.received())).toEqual(['t1', 'draft']));

  // Out of comment mode, the draft's pin stays and the others go.
  await user.click(screen.getByRole('button', { name: 'Comment mode' }));
  await waitFor(() => expect(shownPins(top.received())).toEqual(['draft']));
  expect(screen.getByRole('textbox', { name: 'Comment' })).toHaveValue('Fix');
});

test('on a phone the pins stay while the comments sheet is closed', async () => {
  setViewport(360);
  serveReview({ versions: [1], threads: [threadOn(1, { id: 't1' })] });
  renderRoute('/a/art_1', { me: reviewer });
  const top = simFrame((await frameOf(1)).contentWindow as Window);
  top.ready();
  await waitFor(() => expect(shownPins(top.received())).toEqual(['t1']));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});
