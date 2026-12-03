/**
 * The viewer page's toolbar and status line, as the server writes them
 * (`apps/server/src/content/pdf-page.ts`): the root element `[data-pw-pdf]` carries the file's
 * URL and the strings the script needs, in the server's language; buttons name their action in
 * `data-action`; `[data-count]` shows the page, `[data-status]` the loading line or why the PDF
 * cannot be shown. The root's `data-state` is `loading`, then `shown` or `failed`, for the
 * stylesheet. Nothing here knows PDF.js: the script passes what it does and what it shows.
 */

/** The page the reader is on, how many there are, and the zoom. */
export interface ViewState {
  page: number;
  pages: number;
  /** The zoom as a factor of the page's own size. */
  scale: number;
  /** The zoom follows the width of the frame. */
  fitWidth: boolean;
}

export interface ViewActions {
  zoomOut(): void;
  zoomIn(): void;
  fitWidth(): void;
}

export interface Controls {
  /** Shows `state` in the count and the buttons. */
  show(state: ViewState): void;
  /** The pages are on screen: the loading line goes and the buttons work. */
  loaded(): void;
  /** The PDF cannot be shown: `message` stands in for it, and the buttons go. */
  fail(message: string): void;
}

/** The zoom PDF.js keeps to (its `MIN_SCALE` and `MAX_SCALE`): at either end, a button rests. */
export const MIN_SCALE = 0.1;
export const MAX_SCALE = 25;

/** `template` with each `{{name}}` of `values` filled in; an unknown one stays as written. */
export function fill(template: string, values: Readonly<Record<string, number>>): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : placeholder,
  );
}

/**
 * What the page says when its PDF cannot be opened, in the words the server wrote on `root`:
 * that it asks for a password (PDF.js's `PasswordException`), or that it cannot be shown at all
 * (anything else: a damaged file, one that is no PDF, a failed request).
 */
export function failureMessage(root: HTMLElement, error: unknown): string {
  const name = typeof error === 'object' && error !== null ? Reflect.get(error, 'name') : null;
  const message = name === 'PasswordException' ? root.dataset.password : root.dataset.failed;
  return message ?? '';
}

/** The element under `root` that `selector` finds; throws when the page lacks it. */
function part<T extends Element>(root: ParentNode, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (found === null) throw new Error(`The PDF viewer page has no ${selector}`);
  return found;
}

/**
 * Wires the toolbar of `root` to `actions` and returns what shows the viewer's state. The
 * buttons stay disabled, as the page is written, until `loaded`.
 */
export function bindControls(root: HTMLElement, actions: ViewActions): Controls {
  const button = (action: string) => part<HTMLButtonElement>(root, `[data-action="${action}"]`);
  const zoomOut = button('zoom-out');
  const zoomIn = button('zoom-in');
  const fitWidth = button('fit-width');
  const count = part<HTMLElement>(root, '[data-count]');
  const status = part<HTMLElement>(root, '[data-status]');
  const countText = root.dataset.pageCount ?? '{{page}} / {{total}}';
  const countLabel = root.dataset.pageLabel ?? countText;

  zoomOut.addEventListener('click', () => actions.zoomOut());
  zoomIn.addEventListener('click', () => actions.zoomIn());
  fitWidth.addEventListener('click', () => actions.fitWidth());

  // What the eye reads ("3 / 12"), and what a screen reader says ("Page 3 of 12").
  const seen = document.createElement('span');
  seen.setAttribute('aria-hidden', 'true');
  const said = document.createElement('span');
  said.className = 'pw-pdf-sr';
  count.replaceChildren(seen, said);

  let state: ViewState | null = null;
  let ready = false;
  const render = () => {
    if (!ready || state === null) return;
    zoomOut.disabled = state.scale <= MIN_SCALE;
    zoomIn.disabled = state.scale >= MAX_SCALE;
    fitWidth.disabled = false;
    fitWidth.setAttribute('aria-pressed', String(state.fitWidth));
    const values = { page: state.page, total: state.pages };
    seen.textContent = fill(countText, values);
    said.textContent = fill(countLabel, values);
    count.hidden = state.pages === 0;
  };

  return {
    show(next) {
      state = next;
      render();
    },
    loaded() {
      if (root.dataset.state === 'failed') return;
      ready = true;
      root.dataset.state = 'shown';
      status.textContent = '';
      render();
    },
    fail(message) {
      ready = false;
      root.dataset.state = 'failed';
      for (const b of [zoomOut, zoomIn, fitWidth]) b.disabled = true;
      count.hidden = true;
      status.textContent = message;
    },
  };
}
