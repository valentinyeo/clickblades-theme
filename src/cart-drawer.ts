/**
 * Slide-over cart drawer.
 *
 * Backed by the real Shopify cart: /cart.js to read, /cart/change.js to change a
 * quantity. Every byte of markup is built here, so the drawer works on every
 * page from one compiled asset and the Liquid file stays a skeleton.
 */

import { data, make, money, onClick, onKey, qs, qsa, show } from './dom.ts';

/** One line as /cart.js reports it. */
interface CartLine {
  readonly key: string;
  readonly quantity: number;
  readonly title: string;
  readonly variantTitle: string;
  readonly finalLinePrice: number;
  readonly properties: Readonly<Record<string, string>>;
  readonly url: string | null;
}

/** The cart totals the drawer shows. */
interface CartSummary {
  readonly itemCount: number;
  readonly totalPrice: number;
  readonly lines: readonly CartLine[];
}

/** What other modules may ask the drawer to do. */
export interface CartController {
  open: () => void;
  close: () => void;
  refresh: () => void;
  /** Show a friendly failure inside the drawer instead of a silent no-op. */
  fail: (message: string) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function readProperties(value: unknown): Record<string, string> {
  const properties: Record<string, string> = {};
  if (!isRecord(value)) {
    return properties;
  }
  for (const [key, raw] of Object.entries(value)) {
    if (key.startsWith('_') || raw === null || typeof raw === 'object') {
      continue;
    }
    const text = typeof raw === 'string' ? raw : String(raw);
    if (text !== '') {
      properties[key] = text;
    }
  }
  return properties;
}

/** Parse a /cart.js response, refusing anything unexpected. */
function parseCart(value: unknown): CartSummary | null {
  if (!isRecord(value) || !Array.isArray(value['items'])) {
    return null;
  }
  const lines: CartLine[] = [];
  for (const raw of value['items']) {
    if (!isRecord(raw)) {
      return null;
    }
    const key = asString(raw['key']);
    if (key === '') {
      return null;
    }
    lines.push({
      key,
      quantity: asNumber(raw['quantity']),
      title: asString(raw['product_title'], asString(raw['title'], 'Blade')),
      variantTitle: asString(raw['variant_title']) === 'Default Title' ? '' : asString(raw['variant_title']),
      finalLinePrice: asNumber(raw['final_line_price']),
      properties: readProperties(raw['properties']),
      url: typeof raw['url'] === 'string' ? raw['url'] : null,
    });
  }
  return { itemCount: asNumber(value['item_count']), totalPrice: asNumber(value['total_price']), lines };
}

const PROPERTY_ORDER = ['Fits Vehicle', 'Kit', 'Position', 'Adaptor', 'Driver SKU', 'Passenger SKU', 'Rear SKU'];

function propertiesOf(line: CartLine): HTMLElement | null {
  const names = PROPERTY_ORDER.filter((name) => line.properties[name] !== undefined);
  if (names.length === 0) {
    return null;
  }
  return make('ul', {
    class: 'cb-line__props',
    children: names.map((name) => make('li', { text: `${name}: ${line.properties[name] ?? ''}` })),
  });
}

function lineNode(line: CartLine, busy: { value: boolean }): HTMLElement {
  const quantity = make('span', { class: 'cb-line__count', text: String(line.quantity) });
  const step = (label: string, direction: 'dec' | 'inc'): HTMLButtonElement =>
    make('button', {
      class: 'cb-line__step',
      text: label,
      attrs: {
        type: 'button',
        'data-cb-qty': direction,
        'data-cb-key': line.key,
        'aria-label': `${direction === 'inc' ? 'Add one' : 'Remove one'} ${line.title}`,
      },
    });

  const remove = make('button', {
    class: 'cb-line__remove',
    text: 'Remove',
    attrs: { type: 'button', 'data-cb-qty': 'remove', 'data-cb-key': line.key },
  });

  const title = line.url === null
    ? make('p', { class: 'cb-line__title', text: line.title })
    : make('a', { class: 'cb-line__title', text: line.title, attrs: { href: line.url } });

  const node = make('li', {
    class: 'cb-line',
    attrs: { 'data-cb-line': line.key },
    children: [
      make('div', {
        class: 'cb-line__main',
        children: [
          title,
          line.variantTitle === '' ? null : make('p', { class: 'cb-line__variant', text: line.variantTitle }),
          propertiesOf(line),
        ],
      }),
      make('div', {
        class: 'cb-line__qty',
        attrs: busy.value ? { 'data-cb-busy': 'true' } : {},
        children: [step('−', 'dec'), quantity, step('+', 'inc')],
      }),
      make('p', { class: 'cb-line__price', text: money(line.finalLinePrice / 100) }),
      remove,
    ],
  });
  return node;
}

/** Wire the drawer once, if the theme rendered it. */
export function createCartDrawer(): CartController {
  const root = qs<HTMLElement>('[data-cb-drawer]');
  const lines = qs<HTMLElement>('[data-cb-drawer-lines]');
  const empty = qs<HTMLElement>('[data-cb-drawer-empty]');
  const subtotal = qs<HTMLElement>('[data-cb-drawer-subtotal]');
  const checkout = qs<HTMLAnchorElement>('[data-cb-drawer-checkout]');
  const status = qs<HTMLElement>('[data-cb-drawer-status]');
  const lastTrigger = { element: null as HTMLElement | null };
  const busy = { value: false };

  const setCounts = (count: number): void => {
    for (const badge of qsa<HTMLElement>('[data-cb-cart-count]')) {
      badge.textContent = String(count);
    }
  };

  const render = (cart: CartSummary): void => {
    setCounts(cart.itemCount);
    if (subtotal !== null) {
      subtotal.textContent = money(cart.totalPrice / 100);
    }
    if (lines !== null) {
      lines.replaceChildren(...cart.lines.map((line) => lineNode(line, busy)));
    }
    show(empty, cart.lines.length === 0);
    show(lines, cart.lines.length > 0);
    if (checkout !== null) {
      checkout.toggleAttribute('hidden', cart.lines.length === 0);
    }
  };

  const readCart = (): void => {
    fetch('/cart.js', { headers: { Accept: 'application/json' } })
      .then((response) => (response.ok ? response.json() : null))
      .then((raw: unknown) => {
        const cart = parseCart(raw);
        if (cart !== null) {
          render(cart);
        }
      })
      .catch(() => undefined);
  };

  let openFrame = 0;
  let closeTimer = 0;

  const open = (): void => {
    if (root === null) {
      return;
    }
    window.clearTimeout(closeTimer);
    window.cancelAnimationFrame(openFrame);
    closeTimer = 0;
    openFrame = 0;
    root.removeAttribute('hidden');
    root.setAttribute('aria-hidden', 'false');
    document.body.classList.add('cb-drawer-open');
    readCart();
    void root.offsetWidth;
    openFrame = window.requestAnimationFrame(() => {
      openFrame = 0;
      root.classList.add('cb-drawer--open');
      const first = qs<HTMLElement>('[data-cb-drawer-close]', root);
      if (first !== null) {
        first.focus();
      }
    });
  };

  const close = (): void => {
    if (root === null) {
      return;
    }
    window.cancelAnimationFrame(openFrame);
    window.clearTimeout(closeTimer);
    openFrame = 0;
    root.classList.remove('cb-drawer--open');
    root.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('cb-drawer-open');
    closeTimer = window.setTimeout(() => {
      closeTimer = 0;
      root.setAttribute('hidden', '');
    }, 220);
    if (lastTrigger.element !== null) {
      lastTrigger.element.focus();
    }
  };

  const fail = (message: string): void => {
    if (status !== null) {
      status.textContent = message;
      show(status, true);
    }
  };

  for (const trigger of qsa<HTMLElement>('[data-cb-drawer-open]')) {
    onClick(trigger, (event) => {
      event.preventDefault();
      lastTrigger.element = trigger;
      open();
    });
  }
  for (const closer of qsa<HTMLElement>('[data-cb-drawer-close]')) {
    onClick(closer, (event) => {
      event.preventDefault();
      close();
    });
  }
  onKey('Escape', () => {
    if (root !== null && !root.hasAttribute('hidden')) {
      close();
    }
  });

  // Keyboard focus stays inside the open drawer, the way a modal is expected to
  // behave. Without it Tab walks the page behind the panel.
  onKey('Tab', (event) => {
    if (root === null || root.hasAttribute('hidden')) {
      return;
    }
    const panel = qs<HTMLElement>('.cb-drawer__panel', root);
    if (panel === null) {
      return;
    }
    const focusable = qsa<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])',
      panel,
    );
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (first === undefined || last === undefined) {
      return;
    }
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === null)) {
      event.preventDefault();
      last.focus();
      return;
    }
    if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  });

  onClick(lines, (event) => {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    const button = target.closest<HTMLElement>('[data-cb-qty]');
    if (button === null) {
      return;
    }
    const key = data(button, 'cbKey');
    const direction = data(button, 'cbQty');
    if (key === '' || direction === '') {
      return;
    }
    const line = qs<HTMLElement>(`[data-cb-line="${CSS.escape(key)}"]`, lines ?? document);
    const current = Number.parseInt(
      line?.querySelector('.cb-line__count')?.textContent ?? '1',
      10,
    );
    const next = direction === 'remove'
      ? 0
      : direction === 'inc'
        ? current + 1
        : Math.max(0, current - 1);
    if (busy.value) {
      return;
    }
    busy.value = true;
    if (line !== null) {
      line.setAttribute('data-cb-busy', 'true');
    }
    fetch('/cart/change.js', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ id: key, quantity: next }),
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((raw: unknown) => {
        const cart = parseCart(raw);
        if (cart !== null) {
          render(cart);
        } else {
          readCart();
        }
      })
      .catch(() => readCart())
      .finally(() => {
        busy.value = false;
      });
  });

  return {
    open,
    close,
    refresh: readCart,
    fail,
  };
}
