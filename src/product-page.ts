/**
 * Car kit product page.
 *
 * One Liquid section renders a skeleton that works with no JavaScript. This
 * module upgrades it from the fitment index: the exact blade sizes and SKUs, the
 * adaptor, the warehouse pick slip, the three kits and the related models. It
 * also handles a direct `?car=<fitment id>` link.
 *
 * Adding to the cart has two speeds. When the 174 blade variant ids are bound it
 * posts one line per physical blade. Until then it posts the car kit product's
 * own variant with the exact SKUs as line item properties, so the shop can sell
 * from the day it opens and upgrades itself when the ids are filled in.
 */

import { buildCartAdd, buildKitProductAdd, buildRearAdd } from './cart.ts';
import { postCartAdd } from './cart-api.ts';
import { data, make, money, onClick, qs, qsa, show } from './dom.ts';
import { kitHandle } from './fitment.ts';
import { buildKitView, KIT_LABELS } from './kit.ts';
import type { KitKey, KitPosition, KitView } from './kit.ts';
import type { CartAddPayload, FitmentIndex, VehicleFitment } from './types.ts';

/** A car kit variant as the section rendered it. */
interface KitVariant {
  readonly id: number;
  readonly title: string;
  readonly price: number;
}

/** The JSON payload embedded by the section. */
interface ProductPayload {
  readonly variants: readonly KitVariant[];
  readonly fitmentId: string;
  readonly handle: string;
}

/** What the product page needs from the page shell. */
export interface ProductDeps {
  readonly openCart: () => void;
  readonly refreshCart: () => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function readVariant(raw: unknown): KitVariant | null {
  if (!isRecord(raw)) {
    return null;
  }
  const id = raw['id'];
  const title = raw['title'];
  const price = raw['price'];
  if (typeof id !== 'number' || typeof title !== 'string' || typeof price !== 'number') {
    return null;
  }
  return { id, title, price };
}

/** Parse the embedded product payload, refusing anything unexpected. */
function readPayload(raw: unknown): ProductPayload | null {
  if (!isRecord(raw)) {
    return null;
  }
  const variantsRaw = raw['variants'];
  if (!Array.isArray(variantsRaw)) {
    return null;
  }
  const variants: KitVariant[] = [];
  for (const entry of variantsRaw) {
    const variant = readVariant(entry);
    if (variant !== null) {
      variants.push(variant);
    }
  }
  return {
    variants,
    fitmentId: typeof raw['fitmentId'] === 'string' ? raw['fitmentId'] : '',
    handle: typeof raw['handle'] === 'string' ? raw['handle'] : '',
  };
}

/** The kit a Shopify variant title maps to. */
function kitKeyOf(title: string): KitKey {
  const lowered = title.toLowerCase();
  if (lowered.includes('rear only')) {
    return 'rear';
  }
  if (lowered.includes('rear')) {
    return 'front-rear';
  }
  return 'front';
}

function resolveVehicle(index: FitmentIndex, payload: ProductPayload): VehicleFitment | null {
  const wanted = new URLSearchParams(window.location.search).get('car') ?? payload.fitmentId;
  if (wanted !== '') {
    const byId = index.vehicles.find((vehicle) => vehicle.id === wanted);
    if (byId !== undefined) {
      return byId;
    }
  }
  if (payload.handle !== '') {
    const byHandle = index.vehicles.find((vehicle) => kitHandle(vehicle) === payload.handle);
    if (byHandle !== undefined) {
      return byHandle;
    }
  }
  return null;
}

function renderSizes(view: KitView): HTMLElement {
  const rows = view.lines.map((line) =>
    make('tr', {
      children: [
        make('th', { text: line.position, attrs: { scope: 'row' } }),
        make('td', { text: `${String(line.sizeIn)} in` }),
        make('td', { text: `${String(line.mm)} mm` }),
        make('td', { children: [make('code', { text: line.sku })] }),
        make('td', {
          children: [
            make('span', {
              class: line.needsStaffCheck ? 'cb-badge cb-badge--warn' : 'cb-badge',
              text: line.adaptorLabel,
            }),
          ],
        }),
      ],
    }),
  );
  return make('table', {
    class: 'cb-sizes',
    children: [
      make('caption', {
        class: 'cb-sizes__caption',
        text: `Blades in the box for ${view.vehicle.label}`,
      }),
      make('thead', {
        children: [
          make('tr', {
            children: [
              make('th', { text: 'Position', attrs: { scope: 'col' } }),
              make('th', { text: 'Length', attrs: { scope: 'col' } }),
              make('th', { text: 'Metric', attrs: { scope: 'col' } }),
              make('th', { text: 'SKU', attrs: { scope: 'col' } }),
              make('th', { text: 'Connector', attrs: { scope: 'col' } }),
            ],
          }),
        ],
      }),
      make('tbody', { children: rows }),
    ],
  });
}

const DIAGRAM_ROWS: Readonly<Record<string, number>> = { driver: 0, passenger: 1, rear: 2 };
const DIAGRAM_MAX_IN = 28;
const DIAGRAM_WIDTH = 300;

function renderDiagram(view: KitView): void {
  const line = (position: KitPosition): { sizeIn: number; mm: number; label: string } | null => {
    const found = view.lines.find((entry) => entry.position === position);
    return found === undefined
      ? null
      : {
          sizeIn: found.sizeIn,
          mm: found.mm,
          label: position === 'Driver' ? 'Front driver' : position === 'Passenger' ? 'Front passenger' : 'Rear',
        };
  };
  const rows: Record<string, { sizeIn: number; mm: number; label: string } | null> = {
    driver: line('Driver'),
    passenger: line('Passenger'),
    rear: line('Rear'),
  };

  for (const [name, row] of Object.entries(rows)) {
    const group = qs<SVGElement>(`[data-cb-diagram-row="${name}"]`);
    if (group === null) {
      continue;
    }
    if (row === null) {
      group.setAttribute('hidden', '');
      continue;
    }
    group.removeAttribute('hidden');
    const width = row.sizeIn <= 0
      ? 0
      : Math.round(Math.min(1, row.sizeIn / DIAGRAM_MAX_IN) * DIAGRAM_WIDTH);
    group.querySelector('[data-cb-diagram-bar]')?.setAttribute('width', String(width));
    const label = group.querySelector('[data-cb-diagram-label]');
    if (label !== null) {
      label.textContent = row.label;
    }
    const value = group.querySelector('[data-cb-diagram-value]');
    if (value !== null) {
      value.textContent = `${String(row.sizeIn)} in / ${String(row.mm)} mm`;
    }
    const index = DIAGRAM_ROWS[name] ?? 0;
    group.setAttribute('transform', `translate(0 ${String(index * 46)})`);
  }
}

function renderPickSlip(view: KitView): HTMLElement {
  const rows = view.lines.map((line) =>
    make('tr', {
      children: [
        make('td', { text: line.position }),
        make('td', { children: [make('code', { text: line.sku })] }),
        make('td', { text: `${String(line.sizeIn)} in / ${String(line.mm)} mm` }),
        make('td', { text: line.adaptorCode === '' ? 'TBC' : line.adaptorCode.toUpperCase() }),
      ],
    }),
  );
  return make('div', {
    class: 'cb-pickslip',
    children: [
      make('p', {
        class: 'cb-pickslip__ref',
        text: `Pick for ${view.vehicle.label} · warehouse AUD`,
      }),
      make('table', {
        class: 'cb-sizes cb-sizes--tight',
        children: [
          make('thead', {
            children: [
              make('tr', {
                children: [
                  make('th', { text: 'Position', attrs: { scope: 'col' } }),
                  make('th', { text: 'SKU', attrs: { scope: 'col' } }),
                  make('th', { text: 'Length', attrs: { scope: 'col' } }),
                  make('th', { text: 'Adaptor', attrs: { scope: 'col' } }),
                ],
              }),
            ],
          }),
          make('tbody', { children: rows }),
        ],
      }),
    ],
  });
}

/**
 * Swap the drawn diagram for the arm's own kit photo when our data carries one.
 * With no photo the proportional blade diagram stays, which is the honest
 * picture of what ships.
 */
function renderKitImage(view: KitView): void {
  const url = view.frontAdaptor?.kitImageUrl;
  const visual = qs<HTMLElement>('[data-cb-product] [data-cb-kit-image]');
  if (url === null || url === undefined || visual === null) {
    return;
  }
  visual.replaceChildren(
    make('img', {
      class: 'cb-product__image',
      attrs: { src: url, alt: `${view.vehicle.label} wiper blade kit`, loading: 'lazy' },
    }),
  );
}

function embedUrlFor(url: string): string | null {
  const youtube = /(?:youtube\.com\/watch\?v=|youtu\.be\/)([A-Za-z0-9_-]{6,})/.exec(url);
  const id = youtube?.[1];
  if (id !== undefined) {
    return `https://www.youtube.com/embed/${id}`;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function renderVideo(view: KitView): void {
  const slot = qs<HTMLElement>('[data-cb-video]');
  if (slot === null) {
    return;
  }
  const adaptor = view.frontAdaptor;
  const label = qs<HTMLElement>('[data-cb-video-label]');
  if (label !== null && adaptor !== null) {
    label.textContent = `${adaptor.label} fitting`;
  }
  if (adaptor === null || adaptor.videoUrl === null) {
    return;
  }
  const embed = embedUrlFor(adaptor.videoUrl);
  if (embed === null) {
    return;
  }
  const frame = make('iframe', {
    class: 'cb-video__frame',
    attrs: {
      src: embed,
      title: `${adaptor.label} fitting video`,
      loading: 'lazy',
      allowfullscreen: 'true',
      referrerpolicy: 'strict-origin-when-cross-origin',
      allow: 'accelerometer; encrypted-media; picture-in-picture',
    },
  });
  slot.replaceChildren(frame);
}

function renderRelated(index: FitmentIndex, view: KitView, finderPage: string): void {
  const list = qs<HTMLElement>('[data-cb-related]');
  if (list === null) {
    return;
  }
  const models = [
    ...new Set(
      index.vehicles
        .filter((vehicle) => vehicle.make === view.vehicle.make && vehicle.model !== view.vehicle.model)
        .map((vehicle) => vehicle.model),
    ),
  ].sort((a, b) => a.localeCompare(b));

  if (models.length === 0) {
    show(list, false);
    return;
  }
  list.replaceChildren(
    ...models.map((model) =>
      make('li', {
        children: [
          make('a', {
            class: 'cb-related__link',
            text: model,
            attrs: {
              href: `${finderPage}?make=${encodeURIComponent(view.vehicle.make)}&model=${encodeURIComponent(model)}`,
            },
          }),
        ],
      }),
    ),
  );
  show(list, true);
}

function renderVehicleName(view: KitView): void {
  for (const node of qsa<HTMLElement>('[data-cb-vehicle-name]')) {
    node.textContent = view.vehicle.label;
  }
}

function renderKitCards(view: KitView, variants: readonly KitVariant[]): void {
  const container = qs<HTMLElement>('[data-cb-kits]');
  if (container === null) {
    return;
  }
  const variantFor = (key: KitKey): KitVariant | undefined =>
    variants.find((variant) => kitKeyOf(variant.title) === key);
  const priceFor = (key: KitKey): number => {
    const variant = variantFor(key);
    if (variant !== undefined) {
      return variant.price;
    }
    return view.kits.find((kit) => kit.key === key)?.aud ?? 0;
  };
  const detailFor = (key: KitKey): string => {
    const kit = view.kits.find((entry) => entry.key === key);
    if (kit === undefined) {
      return '';
    }
    return `${String(kit.lineCount)} blade${kit.lineCount === 1 ? '' : 's'}`;
  };

  const cards: HTMLElement[] = [];
  for (const kit of view.kits) {
    const variant = variantFor(kit.key);
    const rearOnly = kit.key === 'rear';
    if (!rearOnly && !view.bound && variant === undefined) {
      continue;
    }
    // Rear only is a single blade line, so it can only be bought once that
    // blade's variant is bound. The card still shows what it costs and says
    // plainly when it becomes available.
    const locked = rearOnly && !view.bound;
    const inputId = `cb-kit-${kit.key}`;
    const checked = cards.length === 0 && !locked;
    cards.push(
      make('div', {
        class: locked ? 'cb-kit-card cb-kit-card--locked' : 'cb-kit-card',
        children: [
          make('input', {
            class: 'cb-kit-card__input',
            attrs: {
              type: 'radio',
              name: 'id',
              id: inputId,
              value: variant === undefined ? '' : String(variant.id),
              'data-cb-kit-key': kit.key,
              ...(checked ? { checked: 'checked' } : {}),
              ...(locked ? { disabled: 'disabled' } : {}),
            },
          }),
          make('label', {
            class: 'cb-kit-card__body',
            attrs: { for: inputId },
            children: [
              make('span', { class: 'cb-kit-card__title', text: KIT_LABELS[kit.key] }),
              make('span', {
                class: 'cb-kit-card__meta',
                text: locked ? 'Ships with the front and rear kit for now' : detailFor(kit.key),
              }),
              make('span', { class: 'cb-kit-card__price', text: money(priceFor(kit.key)) }),
            ],
          }),
        ],
      }),
    );
  }
  container.replaceChildren(...cards);
}

/** Wire the product page when its markup is on the page. */
export function mountProductPage(index: FitmentIndex, deps: ProductDeps): void {
  const root = qs<HTMLElement>('[data-cb-product]');
  if (root === null || root.dataset['cbMounted'] === 'true') {
    return;
  }
  root.dataset['cbMounted'] = 'true';

  const payload = readPayload(
    (() => {
      const source = qs<HTMLScriptElement>('[data-cb-product-json]', root);
      if (source === null) {
        return null;
      }
      try {
        return JSON.parse(source.textContent ?? 'null') as unknown;
      } catch {
        return null;
      }
    })(),
  );
  if (payload === null) {
    return;
  }

  const vehicle = resolveVehicle(index, payload);
  if (vehicle === null) {
    return;
  }
  const view = buildKitView(index, vehicle);
  const finderPage = data(root, 'cbFinderPage') || '/pages/shop-by-make';

  const title = qs<HTMLElement>('[data-cb-kit-title]');
  if (title !== null) {
    title.textContent = `Wiper Blades for ${vehicle.label}`;
  }
  const sizes = qs<HTMLElement>('[data-cb-kit-sizes]');
  if (sizes !== null) {
    sizes.replaceChildren(renderSizes(view));
  }
  renderDiagram(view);
  renderVehicleName(view);
  renderKitCards(view, payload.variants);
  renderKitImage(view);
  renderVideo(view);
  renderRelated(index, view, finderPage);

  const adaptorLabel = qs<HTMLElement>('[data-cb-adaptor-label]');
  if (adaptorLabel !== null) {
    adaptorLabel.textContent = view.frontAdaptor?.label ?? 'Needs staff check';
  }
  const adaptorCode = qs<HTMLElement>('[data-cb-adaptor-code]');
  if (adaptorCode !== null) {
    adaptorCode.textContent = view.frontAdaptor === null ? 'TBC' : view.frontAdaptor.code.toUpperCase();
  }
  show(qs<HTMLElement>('[data-cb-staff-check]'), view.staffCheck);

  const status = qs<HTMLElement>('[data-cb-status]');
  const say = (message: string): void => {
    if (status !== null) {
      status.textContent = message;
      show(status, true);
    }
  };
  const price = qs<HTMLElement>('[data-cb-price]');
  const selectedKey = (): KitKey => {
    const checked = qs<HTMLInputElement>('[data-cb-kits] input[name="id"]:checked', root);
    const key = checked?.dataset['cbKitKey'];
    return key === 'front-rear' || key === 'rear' ? key : 'front';
  };
  const selectedVariantId = (): number => {
    const checked = qs<HTMLInputElement>('[data-cb-kits] input[name="id"]:checked', root);
    const parsed = Number.parseInt(checked?.value ?? '', 10);
    return Number.isInteger(parsed) ? parsed : 0;
  };
  const showPrice = (): void => {
    if (price === null) {
      return;
    }
    const key = selectedKey();
    const variant = payload.variants.find((entry) => kitKeyOf(entry.title) === key);
    const amount = variant?.price ?? view.kits.find((kit) => kit.key === key)?.aud ?? 0;
    price.textContent = money(amount);
  };
  const kits = qs<HTMLElement>('[data-cb-kits]', root);
  kits?.addEventListener('change', () => {
    showPrice();
    renderPickSlipInto(view, selectedKey());
  });
  showPrice();

  const payloadFor = (key: KitKey): CartAddPayload | null => {
    if (view.bound && key !== 'rear') {
      return buildCartAdd(index, vehicle, { includeRear: key === 'front-rear' }).payload;
    }
    if (view.bound) {
      return buildRearAdd(index, vehicle).payload;
    }
    const isPageVehicle = payload.fitmentId === vehicle.id || payload.handle === kitHandle(vehicle);
    if (!isPageVehicle) {
      return null;
    }
    return buildKitProductAdd(view, selectedVariantId(), key).payload;
  };

  const form = qs<HTMLFormElement>('[data-cb-form]', root);
  form?.addEventListener('submit', (event) => {
    event.preventDefault();
    const key = selectedKey();
    let body: CartAddPayload | null = null;
    try {
      body = payloadFor(key);
    } catch {
      say('This kit is not open for online ordering yet. Use Find Your Car and we will take you to the right kit.');
      return;
    }
    if (body === null) {
      say('Open this kit from its own page to order it. Find your car and we will take you there.');
      return;
    }
    const button = qs<HTMLButtonElement>('[data-cb-add]', root);
    button?.setAttribute('disabled', '');
    say('Adding your blades…');
    postCartAdd(body)
      .then(() => {
        say('Added. Your blades are in the cart.');
        deps.refreshCart();
        deps.openCart();
      })
      .catch(() => {
        say('We could not add that kit just now. Please try again or email us and we will sort it today.');
      })
      .finally(() => {
        button?.removeAttribute('disabled');
      });
  });

  renderPickSlipInto(view, view.kits.some((kit) => kit.key === 'front-rear') ? 'front-rear' : 'front');
}

function renderPickSlipInto(view: KitView, key: KitKey = 'front-rear'): void {
  const body = qs<HTMLElement>('[data-cb-pick-slip-body]');
  if (body === null) {
    return;
  }
  const kit = view.kits.find((entry) => entry.key === key) ?? view.kits[0];
  const lines = kit === undefined ? view.lines : view.lines.filter((line) => kit.skus.includes(line.sku));
  body.replaceChildren(
    renderPickSlip({ ...view, lines }),
    make('p', {
      class: 'cb-pickslip__total',
      text: `Kit subtotal ${money(kit?.aud ?? 0)} AUD`,
    }),
  );
}
