import { beforeEach, expect, test, vi } from 'vitest';
import {
  bindControls,
  failureMessage,
  fill,
  MAX_SCALE,
  MIN_SCALE,
  type ViewState,
} from '../src/controls.ts';

/** The page as the server writes it, but for the PDF's URL and the bar's icons. */
const PAGE = `
<div class="pw-pdf" data-pw-pdf data-state="loading" data-file="http://x/c/tok/a.pdf"
  data-page-count="{{page}} / {{total}}" data-page-label="Page {{page}} of {{total}}"
  data-failed="This PDF could not be shown." data-password="This PDF needs a password.">
  <div class="pw-pdf-bar" role="toolbar">
    <p class="pw-pdf-count" data-count hidden></p>
    <button type="button" data-action="zoom-out" disabled>-</button>
    <button type="button" data-action="zoom-in" disabled>+</button>
    <button type="button" data-action="fit-width" aria-pressed="true" disabled>|</button>
  </div>
  <div data-scroll><div class="pdfViewer"></div></div>
  <p data-status role="status">Loading…</p>
</div>`;

let root: HTMLElement;
const actions = { zoomOut: vi.fn(), zoomIn: vi.fn(), fitWidth: vi.fn() };

beforeEach(() => {
  document.body.innerHTML = PAGE;
  root = document.querySelector<HTMLElement>('[data-pw-pdf]') as HTMLElement;
  vi.clearAllMocks();
});

const button = (action: string) =>
  root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`) as HTMLButtonElement;
const count = () => root.querySelector<HTMLElement>('[data-count]') as HTMLElement;
const status = () => root.querySelector<HTMLElement>('[data-status]')?.textContent;
const state = (over: Partial<ViewState> = {}): ViewState => ({
  page: 1,
  pages: 3,
  scale: 1.25,
  fitWidth: true,
  ...over,
});

test('fill puts numbers in their placeholders and leaves unknown ones', () => {
  expect(fill('{{page}} / {{total}}', { page: 2, total: 9 })).toBe('2 / 9');
  expect(fill('Page {{ page }} of {{other}}', { page: 2 })).toBe('Page 2 of {{other}}');
});

test('until the pages are shown, the buttons rest and the loading line stays', () => {
  const controls = bindControls(root, actions);
  controls.show(state());
  for (const action of ['zoom-out', 'zoom-in', 'fit-width'])
    expect(button(action).disabled).toBe(true);
  expect(count().hidden).toBe(true);
  expect(status()).toBe('Loading…');
  expect(root.dataset.state).toBe('loading');
});

test('once shown, the count reads and says the page, and each button does its action', () => {
  const controls = bindControls(root, actions);
  controls.loaded();
  controls.show(state({ page: 2, pages: 12 }));
  expect(root.dataset.state).toBe('shown');
  expect(status()).toBe('');
  expect(count().hidden).toBe(false);
  const [seen, said] = Array.from(count().children);
  expect(seen?.getAttribute('aria-hidden')).toBe('true');
  expect(seen?.textContent).toBe('2 / 12');
  expect(said?.textContent).toBe('Page 2 of 12');

  button('zoom-out').click();
  button('zoom-in').click();
  button('fit-width').click();
  expect(actions.zoomOut).toHaveBeenCalledOnce();
  expect(actions.zoomIn).toHaveBeenCalledOnce();
  expect(actions.fitWidth).toHaveBeenCalledOnce();
  expect(button('fit-width').getAttribute('aria-pressed')).toBe('true');

  controls.show(state({ fitWidth: false, scale: 2 }));
  expect(button('fit-width').getAttribute('aria-pressed')).toBe('false');
});

test('zooming rests at either end of the scales PDF.js keeps to', () => {
  const controls = bindControls(root, actions);
  controls.loaded();
  controls.show(state({ scale: MIN_SCALE }));
  expect(button('zoom-out').disabled).toBe(true);
  expect(button('zoom-in').disabled).toBe(false);
  controls.show(state({ scale: MAX_SCALE }));
  expect(button('zoom-out').disabled).toBe(false);
  expect(button('zoom-in').disabled).toBe(true);
});

test('a PDF that cannot be shown says why, and nothing turns the controls back on', () => {
  const controls = bindControls(root, actions);
  controls.loaded();
  controls.show(state());
  controls.fail(failureMessage(root, Object.assign(new Error('x'), { name: 'PasswordException' })));
  expect(root.dataset.state).toBe('failed');
  expect(status()).toBe('This PDF needs a password.');
  expect(count().hidden).toBe(true);
  controls.loaded();
  controls.show(state());
  expect(root.dataset.state).toBe('failed');
  for (const action of ['zoom-out', 'zoom-in', 'fit-width'])
    expect(button(action).disabled).toBe(true);
});

test('every failure but a password is the same plain message', () => {
  for (const error of [
    Object.assign(new Error('bad'), { name: 'InvalidPDFException' }),
    Object.assign(new Error('404'), { name: 'ResponseException' }),
    new TypeError('fetch failed'),
    'a string',
    null,
  ]) {
    expect(failureMessage(root, error)).toBe('This PDF could not be shown.');
  }
});

test('a page without one of its parts is an error, not a silent viewer', () => {
  root.querySelector('[data-count]')?.remove();
  expect(() => bindControls(root, actions)).toThrow('The PDF viewer page has no [data-count]');
});
