/**
 * Car kit product page.
 *
 * One Liquid section renders a skeleton that works with no JavaScript. This
 * module upgrades it from the fitment index: the exact blade sizes and SKUs, the
 * adaptor, the warehouse pick slip, the kits and the related models.
 *
 * The same section is the live car page. `?car=<fitment id>` resolves a vehicle
 * straight from the index, unhides the page, hides the generic search form and
 * fills every block, so a shopper can open a full product page before its
 * Shopify product exists. Imported kit products keep their `/products/<handle>`
 * URL and resolve through the embedded product payload instead.
 *
 * Adding to the cart has two speeds. When the blade variant ids are bound it
 * posts one line per physical blade. Until then it posts the car kit product's
 * own variant with the exact SKUs as line item properties, so the shop can sell
 * from the day it opens and upgrades itself when the ids are filled in. A car
 * page with no product behind it says so plainly instead of faking a cart line.
 */

import { buildCartAdd, buildKitProductAdd, buildRearAdd, CartError } from './cart.ts';
import { postCartAdd } from './cart-api.ts';
import { createCarThumb, readCarImagesKey, vehicleImageUrl } from './car-images.ts';
import { data, make, money, onClick, qs, qsa, show } from './dom.ts';
import { kitHandle } from './fitment.ts';
import { BLADE_STYLE_LABELS, buildKitView, kitPillText, parseBladeStyle, pickSlipStyleLine } from './kit.ts';
import { checkKitStock, outOfStockMessage, readStockConfig } from './stock.ts';
import type { BladeStyle, KitKey, KitLine, KitPosition, KitPrice, KitView } from './kit.ts';
import type { Blade3dController } from './blade-3d.ts';
import type { KitStockResult } from './stock.ts';
import type { CartAddPayload, FitmentIndex, VehicleFitment } from './types.ts';

/** A car kit variant as the section rendered it. */
export interface KitVariant {
  readonly id: number;
  readonly title: string;
  readonly price: number;
  /** The was-price Shopify carries, or 0 when the variant has none. */
  readonly compareAt: number;
  /** Shopify's stock state for this variant, null when it was not published. */
  readonly available: boolean | null;
}

/** The JSON payload embedded by the section. */
interface ProductPayload {
  /** Shopify's product-level stock state, null on a car page with no product. */
  readonly available: boolean | null;
  readonly tags: readonly string[];
  readonly variants: readonly KitVariant[];
  readonly fitmentId: string;
  readonly handle: string;
}

/** What the product page needs from the page shell. */
export interface ProductDeps {
  readonly openCart: () => void;
  readonly refreshCart: () => void;
  /** The 3D viewer, so the blade stage follows the chosen blade style. */
  readonly blade3d?: Blade3dController;
}

/** How a page resolved the car it should show. */
interface Resolution {
  readonly vehicle: VehicleFitment | null;
  /** The `?car=` value the visitor asked for, empty when none was given. */
  readonly requestedId: string;
  /** True when `?car=` itself resolved, so this is a live car page visit. */
  readonly matchedRequest: boolean;
}

/** One car photo request shared by the vehicle card and the feature card. */
const PRODUCT_CAR_IMAGE_WIDTH = 640;

/** The customer-facing name of a kit, for the chooser. */
const KIT_CHOOSER_LABELS: Readonly<Record<KitKey, string>> = {
  front: 'Front Only',
  'front-rear': 'Front + Rear',
  rear: 'Rear Only',
};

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
  const compareAt = raw['compareAt'];
  const available = raw['available'];
  return {
    id,
    title,
    price,
    compareAt: typeof compareAt === 'number' && compareAt > price ? compareAt : 0,
    available: typeof available === 'boolean' ? available : null,
  };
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
  const tagsRaw = raw['tags'];
  const tags = Array.isArray(tagsRaw)
    ? tagsRaw.filter((tag): tag is string => typeof tag === 'string')
    : [];
  const available = raw['available'];
  return {
    available: typeof available === 'boolean' ? available : null,
    tags,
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

/**
 * Resolve the car this page shows: an explicit `?car=` id first, then the kit
 * product's own fitment, then the imported handle. The requested id is returned
 * either way so an unknown car can be reported instead of silently dropped.
 */
function resolveVehicle(index: FitmentIndex, payload: ProductPayload): Resolution {
  const requestedId = new URLSearchParams(window.location.search).get('car')?.trim() ?? '';
  if (requestedId !== '') {
    const byId = index.vehicles.find((vehicle) => vehicle.id === requestedId);
    if (byId !== undefined) {
      return { vehicle: byId, requestedId, matchedRequest: true };
    }
  }
  if (payload.fitmentId !== '') {
    const byFitment = index.vehicles.find((vehicle) => vehicle.id === payload.fitmentId);
    if (byFitment !== undefined) {
      return { vehicle: byFitment, requestedId, matchedRequest: false };
    }
  }
  if (payload.handle !== '') {
    const byHandle = index.vehicles.find((vehicle) => kitHandle(vehicle) === payload.handle);
    if (byHandle !== undefined) {
      return { vehicle: byHandle, requestedId, matchedRequest: false };
    }
  }
  return { vehicle: null, requestedId, matchedRequest: false };
}

/**
 * The Sizes and SKUs table. On a phone the five columns need more room than the
 * card has, so the table sits in `.cb-sizes__scroll` and scrolls sideways
 * inside it instead of breaking headers such as "Position" mid-word.
 */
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
  return make('div', {
    class: 'cb-sizes__scroll',
    children: [
      make('table', {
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
      }),
    ],
  });
}

type DiagramRow = 'driver' | 'passenger' | 'rear';

/** One blade row the drawing shows for the selected kit. */
export interface DiagramLine {
  readonly row: DiagramRow;
  readonly position: KitPosition;
  readonly sizeIn: number;
  readonly mm: number;
  readonly label: string;
  readonly isRear: boolean;
}

const DIAGRAM_ROWS: Readonly<Record<DiagramRow, number>> = { driver: 0, passenger: 1, rear: 2 };
const DIAGRAM_MAX_IN = 28;
const DIAGRAM_WIDTH = 292;
const DIAGRAM_VIEWBOX_WIDTH = 300;
const DIAGRAM_BASE_Y = 34;
const DIAGRAM_ROW_GAP = 46;
/** Tall enough for one row at y 0. */
const DIAGRAM_VIEWBOX_ONE_ROW = '0 0 300 58';
/** Tall enough for the two front rows at y 0 and 46, each 46px deep. */
const DIAGRAM_VIEWBOX_FRONT_ONLY = '0 0 300 105';
/** Adds the rear row at y 92, so the drawing holds all three rows. */
const DIAGRAM_VIEWBOX_WITH_REAR = '0 0 300 150';

/** The optional studio photo URL for each blade family, empty when unset. */
export interface BladePhotoUrls {
  readonly standard: string;
  readonly spray: string;
  readonly rear: string;
}

const BLADE_PHOTO_META: Readonly<Record<'standard' | 'spray' | 'rear', string>> = {
  standard: 'cb-blade-photo-standard',
  spray: 'cb-blade-photo-spray',
  rear: 'cb-blade-photo-rear',
};

interface BladeCurve {
  readonly beamPath: string;
  readonly edgePath: string;
  readonly clipX: number;
  readonly clipY: number;
  readonly clipWidth: number;
  readonly clipHeight: number;
}

/** Read the three optional blade photo URLs from a meta tag reader. */
export function parseBladePhotoUrls(read: (name: string) => string | null): BladePhotoUrls {
  const one = (name: string): string => (read(name) ?? '').trim();
  return {
    standard: one(BLADE_PHOTO_META.standard),
    spray: one(BLADE_PHOTO_META.spray),
    rear: one(BLADE_PHOTO_META.rear),
  };
}

/** Read the three optional blade photo URLs the layout published. */
function readBladePhotoUrls(root: ParentNode = document): BladePhotoUrls {
  return parseBladePhotoUrls((name) => {
    const meta = root.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
    return meta === null ? null : meta.getAttribute('content');
  });
}

/** Parse the clip photo map the product section embedded, ignoring bad entries. */
export function readClipPhotoMap(root: ParentNode = document): Readonly<Record<string, string>> {
  const source = root.querySelector<HTMLScriptElement>('[data-cb-clip-photos]');
  if (source === null) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(source.textContent ?? 'null') as unknown;
  } catch {
    return {};
  }
  if (!isRecord(parsed)) {
    return {};
  }
  const map: Record<string, string> = {};
  for (const [label, url] of Object.entries(parsed)) {
    if (typeof url === 'string' && url.trim() !== '') {
      map[label] = url.trim();
    }
  }
  return map;
}

/** Look up an adaptor clip photo by its embossed label, ignoring case and spaces. */
export function clipPhotoForLabel(
  label: string | null | undefined,
  map: Readonly<Record<string, string>>,
): string {
  const wanted = (label ?? '').trim().toLowerCase();
  if (wanted === '') {
    return '';
  }
  for (const [key, value] of Object.entries(map)) {
    if (key.trim().toLowerCase() === wanted) {
      return value.trim();
    }
  }
  return '';
}

/** Pick the photo for one visible row, falling back from spray to standard. */
export function selectBladePhotoUrl(photos: BladePhotoUrls, style: BladeStyle, isRear: boolean): string {
  if (isRear) {
    return photos.rear;
  }
  return style === 'spray' ? photos.spray || photos.standard : photos.standard;
}

/** Scale a blade photo to the car's inch length, kept between 25% and 100%. */
export function bladePhotoWidthPercent(sizeIn: number): number {
  return Math.round(Math.max(25, Math.min(100, (sizeIn / DIAGRAM_MAX_IN) * 100)));
}

/**
 * The blade rows the diagram shows for one selected kit. Front only hides the
 * rear row even on a car with a rear wiper, and Rear Only shows just the rear.
 */
export function diagramLinesForKit(view: KitView, key: KitKey): readonly DiagramLine[] {
  const visible = view.lines.filter((line) => {
    if (key === 'front') {
      return line.role === 'front';
    }
    if (key === 'rear') {
      return line.role === 'rear';
    }
    return true;
  });
  return visible.map((line) => {
    const row: DiagramRow =
      line.position === 'Driver' ? 'driver' : line.position === 'Passenger' ? 'passenger' : 'rear';
    return {
      row,
      position: line.position,
      sizeIn: line.sizeIn,
      mm: line.mm,
      label: row === 'driver' ? 'Front driver' : row === 'passenger' ? 'Front passenger' : 'Rear',
      isRear: row === 'rear',
    };
  });
}

/** Build a proportional, centred curved frameless beam blade silhouette and clip. */
export function bladeCurveGeometry(sizeIn: number, isRear: boolean): BladeCurve {
  const width =
    sizeIn <= 0
      ? 0
      : Math.max(48, Math.round(Math.min(1, sizeIn / DIAGRAM_MAX_IN) * DIAGRAM_WIDTH));
  const x0 = (DIAGRAM_VIEWBOX_WIDTH - width) / 2;
  const x1 = x0 + width;
  const xm = DIAGRAM_VIEWBOX_WIDTH / 2;
  const arch = Math.max(4, Math.min(8, Math.round(width * 0.032)));
  const topControlY = DIAGRAM_BASE_Y - arch - 4;
  const bottomControlY = DIAGRAM_BASE_Y - arch + 1;
  const edgeControlY = DIAGRAM_BASE_Y - arch + 3;
  const peakY = (DIAGRAM_BASE_Y + topControlY) / 2;
  const clipWidth = isRear ? 20 : 26;
  const clipHeight = isRear ? 6 : 7;
  return {
    beamPath:
      width <= 0
        ? ''
        : `M ${String(x0)} ${String(DIAGRAM_BASE_Y)} Q ${String(xm)} ${String(topControlY)} ${String(x1)} ${String(DIAGRAM_BASE_Y)} L ${String(x1 - 2)} ${String(DIAGRAM_BASE_Y + 3)} Q ${String(xm)} ${String(bottomControlY)} ${String(x0 + 2)} ${String(DIAGRAM_BASE_Y + 3)} Z`,
    edgePath:
      width <= 0
        ? ''
        : `M ${String(x0 + 3)} ${String(DIAGRAM_BASE_Y + 4)} Q ${String(xm)} ${String(edgeControlY)} ${String(x1 - 3)} ${String(DIAGRAM_BASE_Y + 4)}`,
    clipX: Math.round((xm - clipWidth / 2) * 10) / 10,
    clipY: Math.round((peakY - 5) * 10) / 10,
    clipWidth,
    clipHeight,
  };
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgNode<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Readonly<Record<string, string>>,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) {
    node.setAttribute(name, value);
  }
  return node;
}

/** One compact centred blade row for a line that has no studio photo yet. */
function inlineBladeSvg(line: DiagramLine): SVGSVGElement {
  const curve = bladeCurveGeometry(line.sizeIn, line.isRear);
  const svg = svgNode('svg', {
    class: 'cb-bladediagram cb-bladediagram--inline',
    viewBox: '0 18 300 26',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  svg.append(
    svgNode('path', { class: 'cb-bladediagram__beam', d: curve.beamPath }),
    svgNode('path', { class: 'cb-bladediagram__edge', d: curve.edgePath }),
    svgNode('rect', {
      class: 'cb-bladediagram__clip',
      x: String(curve.clipX),
      y: String(curve.clipY),
      width: String(curve.clipWidth),
      height: String(curve.clipHeight),
      rx: '2',
    }),
  );
  return svg;
}

/** Draw the centred photo stack in place of the SVG; false keeps the diagram. */
function renderBladePhotos(visible: readonly DiagramLine[], style: BladeStyle): boolean {
  const svg = qs<SVGSVGElement>('[data-cb-product] .cb-bladediagram');
  const host = qs<HTMLElement>('[data-cb-product] [data-cb-diagram-photos]');
  if (svg === null || host === null) {
    return false;
  }
  const photos = readBladePhotoUrls();
  const rows = visible.map((line) => ({
    line,
    url: selectBladePhotoUrl(photos, style, line.isRear),
  }));
  if (rows.length === 0 || rows.every((row) => row.url === '')) {
    host.hidden = true;
    host.replaceChildren();
    svg.style.display = '';
    return false;
  }
  host.replaceChildren(
    ...rows.map(({ line, url }) => {
      let visual: HTMLElement | SVGSVGElement;
      if (url === '') {
        visual = inlineBladeSvg(line);
      } else {
        const img = make('img', {
          class: 'cb-bladediagram__photo',
          attrs: {
            src: url,
            alt: `${line.label} ${String(line.sizeIn)} inch wiper blade`,
            loading: 'eager',
          },
        });
        img.style.width = `${String(bladePhotoWidthPercent(line.sizeIn))}%`;
        visual = img;
      }
      return make('div', {
        class: 'cb-bladediagram-photos__row',
        attrs: { 'data-cb-diagram-photo-row': line.row },
        children: [
          make('div', {
            class: 'cb-bladediagram-photos__head',
            children: [
              make('span', { class: 'cb-bladediagram__label', text: line.label }),
              make('span', {
                class: 'cb-bladediagram__value',
                text: `${String(line.sizeIn)} in / ${String(line.mm)} mm`,
              }),
            ],
          }),
          visual,
        ],
      });
    }),
  );
  host.hidden = false;
  svg.style.display = 'none';
  return true;
}

function renderDiagram(view: KitView, key: KitKey, style: BladeStyle): void {
  const diagram = qs<SVGSVGElement>('[data-cb-product] .cb-bladediagram');
  const visible = diagramLinesForKit(view, key);
  const visibleRows = new Map<DiagramRow, { readonly line: DiagramLine; readonly index: number }>();
  visible.forEach((line, index) => {
    visibleRows.set(line.row, { line, index });
  });
  const allRows: readonly DiagramRow[] = ['driver', 'passenger', 'rear'];

  for (const name of allRows) {
    const group = qs<SVGElement>(`[data-cb-product] [data-cb-diagram-row="${name}"]`);
    if (group === null) {
      continue;
    }
    const entry = visibleRows.get(name);
    if (entry === undefined) {
      // An SVG group ignores the HTML hidden attribute, so hide it both ways.
      group.setAttribute('hidden', '');
      group.style.display = 'none';
      continue;
    }
    group.removeAttribute('hidden');
    group.style.display = '';
    const { line, index } = entry;
    const curve = bladeCurveGeometry(line.sizeIn, line.isRear);
    group.querySelector('[data-cb-diagram-beam]')?.setAttribute('d', curve.beamPath);
    group.querySelector('[data-cb-diagram-edge]')?.setAttribute('d', curve.edgePath);
    const clip = group.querySelector('[data-cb-diagram-clip]');
    if (clip !== null) {
      clip.setAttribute('x', String(curve.clipX));
      clip.setAttribute('y', String(curve.clipY));
      clip.setAttribute('width', String(curve.clipWidth));
      clip.setAttribute('height', String(curve.clipHeight));
    }
    const label = group.querySelector('[data-cb-diagram-label]');
    if (label !== null) {
      label.textContent = line.label;
    }
    const value = group.querySelector('[data-cb-diagram-value]');
    if (value !== null) {
      value.textContent = `${String(line.sizeIn)} in / ${String(line.mm)} mm`;
    }
    group.setAttribute('transform', `translate(0 ${String(index * DIAGRAM_ROW_GAP)})`);
  }

  const viewBox =
    visible.length >= 3
      ? DIAGRAM_VIEWBOX_WITH_REAR
      : visible.length === 2
        ? DIAGRAM_VIEWBOX_FRONT_ONLY
        : DIAGRAM_VIEWBOX_ONE_ROW;
  diagram?.setAttribute('viewBox', viewBox);

  // A studio photo stack replaces the drawing when at least one visible row
  // has a photo and the adaptor kit image is not already filling the stage.
  const kitImageUrl = view.frontAdaptor?.kitImageUrl;
  const hasAdaptorKitImage = kitImageUrl !== null && kitImageUrl !== undefined && kitImageUrl !== '';
  if (!hasAdaptorKitImage) {
    renderBladePhotos(visible, style);
  }
}

/** The size chips laid over the blade stage, filtered to the selected kit. */
function renderStageSizes(view: KitView, key: KitKey): void {
  const host = qs<HTMLElement>('[data-cb-stage-sizes]');
  if (host === null) {
    return;
  }
  const lines = diagramLinesForKit(view, key);
  host.replaceChildren(
    ...lines.map((line) =>
      make('span', {
        class: 'cb-stage__size',
        text: `${line.position} ${String(line.sizeIn)} in / ${String(line.mm)} mm`,
      }),
    ),
  );
  show(host, lines.length > 0);
}

function renderKitPill(key: KitKey, style: BladeStyle): void {
  const pill = qs<HTMLElement>('[data-cb-kit-pill]');
  if (pill !== null) {
    pill.textContent = kitPillText(key, style);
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
      make('div', {
        class: 'cb-sizes__scroll',
        children: [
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

function renderAdaptorPhoto(view: KitView, clipPhotoMap: Readonly<Record<string, string>>): void {
  const photo = qs<HTMLImageElement>('[data-cb-product] [data-cb-adaptor-photo]');
  const svg = qs<SVGElement>('[data-cb-product] [data-cb-adaptor-svg]');
  if (photo === null || svg === null) {
    return;
  }
  const label = view.frontAdaptor?.label ?? '';
  const url = clipPhotoForLabel(label, clipPhotoMap);
  if (url === '') {
    photo.hidden = true;
    photo.removeAttribute('src');
    photo.setAttribute('alt', '');
    svg.removeAttribute('hidden');
    svg.style.display = '';
    return;
  }
  photo.setAttribute('src', url);
  photo.setAttribute('alt', `${label} wiper adaptor clip`);
  photo.hidden = false;
  svg.setAttribute('hidden', '');
  svg.style.display = 'none';
}

function renderVideo(view: KitView, clipPhotoMap: Readonly<Record<string, string>>): void {
  const slot = qs<HTMLElement>('[data-cb-video]');
  if (slot === null) {
    return;
  }
  const adaptor = view.frontAdaptor;
  const embed =
    adaptor !== null && adaptor.videoUrl !== null ? embedUrlFor(adaptor.videoUrl) : null;
  const tileLabel = qs<HTMLElement>('[data-cb-video-tile-label]');
  if (tileLabel !== null) {
    tileLabel.textContent = embed === null ? 'Fitting Guide' : 'Installation Video';
  }
  if (adaptor !== null && embed !== null) {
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
    return;
  }
  const heading = adaptor === null ? 'Adaptor fitting' : adaptor.label;
  const photoUrl = adaptor === null ? '' : clipPhotoForLabel(adaptor.label, clipPhotoMap);
  const children: Node[] = [];
  if (photoUrl !== '') {
    children.push(
      make('img', {
        class: 'cb-video__photo',
        attrs: {
          src: photoUrl,
          alt: `${heading} wiper adaptor clip`,
          loading: 'lazy',
        },
      }),
    );
  }
  children.push(
    make('p', {
      class: 'cb-video__placeholder-title',
      text: heading,
      attrs: { 'data-cb-video-label': '' },
    }),
    make('p', {
      class: 'cb-note',
      text: 'No tools. Click the blade onto the arm and lower it by hand.',
    }),
  );
  slot.replaceChildren(
    make('div', {
      class: photoUrl === '' ? 'cb-video__placeholder' : 'cb-video__placeholder cb-video__placeholder--photo',
      children,
    }),
  );
}

/** The three fitting steps, named for this car's exact front and rear adaptor. */
function renderFittingSteps(view: KitView): void {
  const list = qs<HTMLElement>('[data-cb-fitting-steps]');
  if (list !== null) {
    const front = view.frontAdaptor;
    const rear = view.rearAdaptor;
    const frontName = front === null ? 'front connector' : `${front.label} (${front.code.toUpperCase()})`;
    const steps = [
      `Lift the wiper arm off the glass and press the release tab to slide the old blade off.`,
      `Click the ${frontName} front connector onto the arm until it locks. No tools.`,
      rear === null
        ? 'Lower the blade to the glass and run the wipers once before you drive.'
        : `Repeat at the rear with the ${rear.label} (${rear.code.toUpperCase()}) connector, then run the wipers once.`,
    ];
    list.replaceChildren(...steps.map((text) => make('li', { text })));
  }
  const title = qs<HTMLElement>('[data-cb-fitting-title]');
  if (title !== null) {
    title.textContent = `Fitting guide for ${view.vehicle.label}`;
  }
}

/** The physical specification box: dimensions, SKUs and both adaptor codes. */
function renderSpecs(view: KitView): void {
  const host = qs<HTMLElement>('[data-cb-spec-body]');
  if (host === null) {
    return;
  }
  const cards: HTMLElement[] = view.lines.map((line) =>
    make('div', {
      class: 'cb-spec',
      children: [
        make('span', { class: 'cb-spec__name', text: line.position }),
        make('span', { text: `${String(line.sizeIn)} in / ${String(line.mm)} mm` }),
        make('span', { children: [make('code', { text: line.sku })] }),
      ],
    }),
  );
  const adaptorCard = (name: string, code: string, label: string): HTMLElement =>
    make('div', {
      class: 'cb-spec',
      children: [
        make('span', { class: 'cb-spec__name', text: name }),
        make('span', { text: label }),
        make('span', { children: [make('code', { text: code === '' ? 'TBC' : code.toUpperCase() })] }),
      ],
    });
  cards.push(
    adaptorCard(
      'Front adaptor',
      view.frontAdaptor?.code ?? '',
      view.frontAdaptor?.label ?? 'Needs staff check',
    ),
  );
  if (view.rearAdaptor !== null) {
    cards.push(adaptorCard('Rear adaptor', view.rearAdaptor.code, view.rearAdaptor.label));
  }
  host.replaceChildren(...cards);
}

function renderRelated(index: FitmentIndex, view: KitView, finderPage: string): void {
  const heading = qs<HTMLElement>('[data-cb-related-heading]');
  if (heading !== null) {
    heading.textContent = `More ${view.vehicle.make} models`;
  }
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

  const band = qs<HTMLElement>('[data-cb-related-band]') ?? list.closest<HTMLElement>('.cb-band');
  if (models.length === 0) {
    show(list, false);
    show(band, false);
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
  show(band, true);
}

function renderVehicleName(view: KitView): void {
  for (const node of qsa<HTMLElement>('[data-cb-vehicle-name]')) {
    node.textContent = view.vehicle.label;
  }
}

/** `Home / BMW / 2 Series / BMW 2 Series Wipers`. */
function renderBreadcrumb(view: KitView, finderPage: string): void {
  const nav = qs<HTMLElement>('[data-cb-breadcrumb]');
  if (nav === null) {
    return;
  }
  const { make: makeName, model } = view.vehicle;
  nav.replaceChildren(
    make('ol', {
      attrs: { role: 'list' },
      children: [
        make('li', {
          children: [make('a', { text: 'Home', attrs: { href: '/' } })],
        }),
        make('li', {
          children: [
            make('a', {
              text: makeName,
              attrs: { href: `${finderPage}?make=${encodeURIComponent(makeName)}` },
            }),
          ],
        }),
        make('li', {
          children: [
            make('a', {
              text: model,
              attrs: {
                href: `${finderPage}?make=${encodeURIComponent(makeName)}&model=${encodeURIComponent(model)}`,
              },
            }),
          ],
        }),
        make('li', {
          text: `${makeName} ${model} Wipers`,
          attrs: { 'aria-current': 'page' },
        }),
      ],
    }),
  );
}

/** The "Fits your selected vehicle" card above the price. */
function renderVehicleCard(view: KitView): void {
  const thumb = qs<HTMLElement>('[data-cb-car-thumb]');
  if (thumb !== null) {
    // The one photo on the page a shopper sees without scrolling, so it loads
    // eagerly. On a 390px phone the card sits above the fold and a lazy photo
    // only starts downloading after the layout settles.
    thumb.replaceChildren(
      createCarThumb(view.vehicle, readCarImagesKey(), PRODUCT_CAR_IMAGE_WIDTH, true),
    );
  }
  const title = qs<HTMLElement>('[data-cb-vehicle-card-title]');
  if (title !== null) {
    title.textContent = view.vehicle.label;
  }
}

/**
 * The feature card photo URL for the selected car, at the same width as the
 * vehicle card so the browser reuses the one cached CarImages response. Null
 * keeps the built-in photo when the key is blank or a manual override is set.
 */
export function featureCarImageUrl(
  vehicle: VehicleFitment,
  key: string,
  hasCustomPhoto: boolean,
): string | null {
  if (hasCustomPhoto) {
    return null;
  }
  return vehicleImageUrl(vehicle, key, PRODUCT_CAR_IMAGE_WIDTH);
}

/**
 * Swap the built-in highway photo for the shopper's selected car when CarImages
 * has a key and the merchant has not uploaded a manual override. A failed load
 * restores the built-in photo and its plain 16/9 framing, so no broken image
 * ever shows.
 */
function renderFeatureCarPhoto(view: KitView): void {
  const img = qs<HTMLImageElement>('[data-cb-feature-car-img]');
  const media = qs<HTMLElement>('[data-cb-feature-car-media]');
  if (img === null || media === null || img.dataset['cbFeatureCarCustom'] === 'true') {
    return;
  }
  const url = featureCarImageUrl(view.vehicle, readCarImagesKey(), false);
  if (url === null) {
    return;
  }
  const fallbackSrc = img.dataset['cbFallbackSrc'] ?? img.getAttribute('src') ?? '';
  img.dataset['cbFallbackSrc'] = fallbackSrc;
  img.addEventListener(
    'error',
    () => {
      img.src = fallbackSrc;
      media.classList.remove('cb-feature-card__media--car');
      delete img.dataset['cbFeatureCarLive'];
    },
    { once: true },
  );
  img.src = url;
  img.alt = `${view.vehicle.label} ready for Australian roads`;
  img.dataset['cbFeatureCarLive'] = 'true';
  img.loading = 'lazy';
  media.classList.add('cb-feature-card__media--car');
}

/**
 * Find the Shopify kit variant that sells `key` in `style`.
 *
 * Pre-imported Top-50 car products only have Standard Beam kit variants, so
 * Spray Wiper front kits return `undefined` until the `<size>-WET` SKUs are
 * bound to real Shopify variant IDs. Keeping this `undefined` leaves the
 * chooser option value blank, suppresses Standard Beam compare-at pricing, and
 * stops an unbound Spray Wiper add from billing Standard Beam pricing.
 */
export function kitVariantFor(
  variants: readonly KitVariant[],
  key: KitKey,
  style: BladeStyle,
): KitVariant | undefined {
  if (style === 'spray' && key !== 'rear') {
    return undefined;
  }
  return variants.find((variant) => kitKeyOf(variant.title) === key);
}

/**
 * Resolve the `/cart/add.js` body for a product page submit, or `null` when
 * the chosen blade style and kit are not yet bound to a live Shopify variant.
 */
export function resolveKitCartPayload(options: {
  readonly index: FitmentIndex;
  readonly view: KitView;
  readonly styledVehicle: VehicleFitment;
  readonly key: KitKey;
  readonly style: BladeStyle;
  readonly isPageVehicle: boolean;
  readonly selectedVariantId: number;
}): CartAddPayload | null {
  const { index, view, styledVehicle, key, style, isPageVehicle, selectedVariantId } = options;
  if (view.bound && key !== 'rear') {
    return buildCartAdd(index, styledVehicle, { includeRear: key === 'front-rear' }).payload;
  }
  if (view.bound) {
    return buildRearAdd(index, styledVehicle).payload;
  }
  if (style === 'spray' && key !== 'rear') {
    return null;
  }
  if (!isPageVehicle) {
    return null;
  }
  return buildKitProductAdd(view, selectedVariantId, key).payload;
}

function priceFor(
  view: KitView,
  variants: readonly KitVariant[],
  key: KitKey,
  style: BladeStyle,
): number {
  const variant = kitVariantFor(variants, key, style);
  if (variant !== undefined) {
    return variant.price;
  }
  return view.kits.find((kit) => kit.key === key)?.aud ?? 0;
}

function chooserLabel(kit: KitPrice): string {
  return `${KIT_CHOOSER_LABELS[kit.key]} · ${money(kit.aud)}`;
}

/** Fill the kit chooser. Rear options only exist when the car has a rear blade. */
function renderKitChooser(
  view: KitView,
  variants: readonly KitVariant[],
  preferredKey: KitKey = 'front',
  style: BladeStyle = 'standard',
): void {
  const select = qs<HTMLSelectElement>('[data-cb-kit-select]');
  if (select === null) {
    return;
  }
  // Every kit this car has is selectable, Rear Only included, even before a
  // Shopify Rear Only variant exists: the shopper still previews its price,
  // blade length and pick slip. The unbound add is refused at the cart line
  // (rule 6), never by hiding the option.
  select.replaceChildren(
    ...view.kits.map((kit) => {
      const variant = kitVariantFor(variants, kit.key, style);
      return make('option', {
        text: chooserLabel(kit),
        attrs: {
          value: variant === undefined ? '' : String(variant.id),
          'data-cb-kit-key': kit.key,
        },
      });
    }),
  );
  const preferred = view.kits.findIndex((kit) => kit.key === preferredKey);
  select.selectedIndex = preferred === -1 ? 0 : preferred;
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

  const resolution = resolveVehicle(index, payload);
  const clipPhotoMap = readClipPhotoMap(root);
  const host = qs<HTMLElement>('[data-cb-car-preview-host]');
  const searchSection = qs<HTMLElement>('[data-cb-search-section]');

  if (resolution.vehicle === null) {
    if (resolution.requestedId !== '') {
      // An unknown car keeps the generic search usable and says what happened.
      show(host, false);
      show(searchSection, true);
      const note = qs<HTMLElement>('[data-cb-car-preview-note]');
      if (note !== null) {
        note.textContent = `We could not find that car (${resolution.requestedId}). Search by make, model or year below, or use Find Your Car.`;
        show(note, true);
      }
    }
    return;
  }

  const vehicle = resolution.vehicle;
  const finderPage = data(root, 'cbFinderPage') || '/pages/shop-by-make';
  // A spray fit request keeps its blade family across a refresh, so the page
  // opens on the style the shopper was reading.
  let bladeStyle: BladeStyle = parseBladeStyle(new URLSearchParams(window.location.search).get('style'));
  let view: KitView = buildKitView(index, vehicle, bladeStyle);

  // A `?car=` visit is the live car page: show it and retire the search form.
  if (resolution.matchedRequest) {
    show(host, true);
    show(searchSection, false);
    show(qs<HTMLElement>('.cb-faq-section'), false);
    document.documentElement.dataset['cbCarPreview'] = vehicle.id;
  }

  const title = qs<HTMLElement>('[data-cb-kit-title]');
  if (title !== null) {
    title.textContent = `Wiper Blades for ${vehicle.label}`;
  }
  const sizes = qs<HTMLElement>('[data-cb-kit-sizes]');
  if (sizes !== null) {
    sizes.replaceChildren(renderSizes(view));
  }
  const select = qs<HTMLSelectElement>('[data-cb-kit-select]');
  const selectedKey = (): KitKey => {
    const key = select?.selectedOptions[0]?.dataset['cbKitKey'];
    return key === 'front-rear' || key === 'rear' ? key : 'front';
  };
  renderVehicleName(view);
  renderVehicleCard(view);
  renderFeatureCarPhoto(view);
  renderBreadcrumb(view, finderPage);
  renderSpecs(view);
  renderFittingSteps(view);
  renderKitChooser(view, payload.variants, 'front', bladeStyle);
  renderKitImage(view);
  renderDiagram(view, selectedKey(), bladeStyle);
  renderStageSizes(view, selectedKey());
  renderVideo(view, clipPhotoMap);
  renderRelated(index, view, finderPage);

  const adaptorLabel = qs<HTMLElement>('[data-cb-adaptor-label]');
  if (adaptorLabel !== null) {
    adaptorLabel.textContent = view.frontAdaptor?.label ?? 'Needs staff check';
  }
  const adaptorCode = qs<HTMLElement>('[data-cb-adaptor-code]');
  if (adaptorCode !== null) {
    adaptorCode.textContent = view.frontAdaptor === null ? 'TBC' : view.frontAdaptor.code.toUpperCase();
  }
  renderAdaptorPhoto(view, clipPhotoMap);
  show(qs<HTMLElement>('[data-cb-staff-check]'), view.staffCheck);

  const status = qs<HTMLElement>('[data-cb-status]');
  const say = (message: string): void => {
    if (status !== null) {
      status.textContent = message;
      show(status, true);
    }
  };
  const price = qs<HTMLElement>('[data-cb-price]');
  const compare = qs<HTMLElement>('[data-cb-compare]');
  const save = qs<HTMLElement>('[data-cb-save]');
  const selectedVariantId = (): number => {
    const parsed = Number.parseInt(select?.value ?? '', 10);
    return Number.isInteger(parsed) ? parsed : 0;
  };
  const stockConfig = readStockConfig();
  const stockBadge = qs<HTMLElement>('[data-cb-stock-badge]', root);
  const oosPanel = qs<HTMLElement>('[data-cb-oos-panel]', root);
  const oosNote = qs<HTMLElement>('[data-cb-oos-note]', root);
  const oosLink = qs<HTMLAnchorElement>('[data-cb-oos-notify]', root);
  const addButton = qs<HTMLButtonElement>('[data-cb-add]', root);
  const inStock = qs<HTMLElement>('[data-cb-in-stock]', root);
  const stickyBar = qs<HTMLElement>('[data-cb-sticky-atc]', root);
  const stickyPrice = qs<HTMLElement>('[data-cb-sticky-price]', root);
  const stickyLabel = qs<HTMLElement>('[data-cb-sticky-label]', root);
  const stickyAdd = qs<HTMLButtonElement>('[data-cb-sticky-add]', root);
  let currentStock: KitStockResult = { available: true };
  let addButtonAbove = false;
  let adding = false;
  let cartRejectedKey: KitKey | null = null;
  const syncStickyBar = (): void => {
    show(stickyBar, addButtonAbove && currentStock.available);
  };
  const linesForKit = (key: KitKey): readonly KitLine[] => {
    if (key === 'front') {
      return view.lines.filter((line) => line.role === 'front');
    }
    if (key === 'rear') {
      return view.lines.filter((line) => line.role === 'rear');
    }
    return view.lines;
  };
  const notifyHref = (): string =>
    `/search?contact=1&vehicle=${encodeURIComponent(vehicle.label)}&reason=out-of-stock${
      bladeStyle === 'spray' ? '&style=spray' : ''
    }`;
  const refreshStock = (): void => {
    const key = selectedKey();
    const checked = checkKitStock(vehicle, linesForKit(key), stockConfig, {
      available: payload.available,
      tags: payload.tags,
      variants: payload.variants,
      selectedVariantId: kitVariantFor(payload.variants, key, bladeStyle)?.id,
    });
    const nextStock: KitStockResult = !checked.available
      ? checked
      : cartRejectedKey === key
        ? { available: false, reason: 'shopify-unavailable', message: outOfStockMessage(stockConfig) }
        : checked;
    currentStock = nextStock;
    const out = !nextStock.available;
    show(stockBadge, out);
    show(oosPanel, out);
    show(inStock, !out);
    if (!nextStock.available) {
      if (oosNote !== null) {
        oosNote.textContent = nextStock.message;
      }
      if (oosLink !== null) {
        oosLink.setAttribute('href', notifyHref());
      }
      show(status, false);
    }
    if (addButton !== null) {
      addButton.disabled = out || adding;
      if (out) {
        addButton.dataset['cbOos'] = 'true';
      } else {
        delete addButton.dataset['cbOos'];
      }
      addButton.textContent = out ? 'Out of stock' : 'Add to cart';
    }
    if (stickyAdd !== null) {
      stickyAdd.disabled = out || adding;
      if (out) {
        stickyAdd.dataset['cbOos'] = 'true';
      } else {
        delete stickyAdd.dataset['cbOos'];
      }
      stickyAdd.textContent = out ? 'Out of stock' : 'Add to cart';
    }
    syncStickyBar();
  };
  const showPrice = (): void => {
    const key = selectedKey();
    const amount = priceFor(view, payload.variants, key, bladeStyle);
    if (price !== null) {
      price.textContent = money(amount);
    }
    if (stickyPrice !== null) {
      stickyPrice.textContent = money(amount);
    }
    if (stickyLabel !== null) {
      const kitText =
        bladeStyle === 'spray'
          ? `${BLADE_STYLE_LABELS.spray} · ${KIT_CHOOSER_LABELS[key]}`
          : KIT_CHOOSER_LABELS[key];
      stickyLabel.textContent = `${kitText} · Free AU shipping`;
    }
    const variant = kitVariantFor(payload.variants, key, bladeStyle);
    const was = variant?.compareAt ?? 0;
    if (compare !== null) {
      compare.textContent = was > amount ? money(was) : '';
      show(compare, was > amount);
    }
    if (save !== null) {
      const saved = was - amount;
      save.textContent = saved > 0 ? `Save ${money(saved)}` : '';
      show(save, saved > 0);
    }
    renderKitPill(key, bladeStyle);
    refreshStock();
  };

  select?.addEventListener('change', () => {
    cartRejectedKey = null;
    showPrice();
    renderDiagram(view, selectedKey(), bladeStyle);
    renderStageSizes(view, selectedKey());
    renderPickSlipInto(view, selectedKey(), bladeStyle);
    deps.blade3d?.select({ style: bladeStyle, kitKey: selectedKey() });
  });
  showPrice();

  /**
   * The blade family toggle. Picking Spray Wiper rebuilds the kit with the
   * `<size>-WET` front SKUs and AUD prices, then repaints the sizes table, the
   * specs, the chooser, the pick slip, the headline price and the 3D view. An
   * unbound SKU still stops the cart under rule 6, never by inventing an id.
   */
  const applyBladeStyle = (style: BladeStyle): void => {
    const keepKey = selectedKey();
    bladeStyle = style;
    view = buildKitView(index, vehicle, style);
    for (const button of qsa<HTMLElement>('[data-cb-blade-style]')) {
      const active = button.dataset['cbBladeStyle'] === style;
      button.classList.toggle('cb-bladerow__pill--active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    show(qs<HTMLElement>('[data-cb-spray-callout]'), style === 'spray');
    show(qs<HTMLElement>('[data-cb-spray-media]'), style === 'spray');
    const sizesHost = qs<HTMLElement>('[data-cb-kit-sizes]');
    if (sizesHost !== null) {
      sizesHost.replaceChildren(renderSizes(view));
    }
    renderKitChooser(view, payload.variants, keepKey, style);
    renderDiagram(view, selectedKey(), bladeStyle);
    renderStageSizes(view, selectedKey());
    renderSpecs(view);
    renderAdaptorPhoto(view, clipPhotoMap);
    renderPickSlipInto(view, selectedKey(), style);
    showPrice();
    deps.blade3d?.select({ style, kitKey: selectedKey() });
  };
  for (const button of qsa<HTMLElement>('[data-cb-blade-style]')) {
    onClick(button, () => {
      applyBladeStyle(parseBladeStyle(button.dataset['cbBladeStyle']));
    });
  }

  const vehicleForStyle = (): VehicleFitment => {
    const front = view.vehicle.front;
    const frontLines = view.lines.filter((line) => line.role === 'front');
    const driverSku = frontLines[0]?.sku;
    if (bladeStyle === 'standard' || driverSku === undefined) {
      return vehicle;
    }
    if (front.kind === 'pair') {
      const passengerSku = frontLines[1]?.sku ?? front.passenger.sku;
      return {
        ...vehicle,
        front: {
          ...front,
          driver: { ...front.driver, sku: driverSku },
          passenger: { ...front.passenger, sku: passengerSku },
        },
      };
    }
    return {
      ...vehicle,
      front: {
        ...front,
        driver: { ...front.driver, sku: driverSku },
      },
    };
  };

  const payloadFor = (key: KitKey): CartAddPayload | null =>
    resolveKitCartPayload({
      index,
      view,
      styledVehicle: vehicleForStyle(),
      key,
      style: bladeStyle,
      isPageVehicle: payload.fitmentId === vehicle.id || payload.handle === kitHandle(vehicle),
      selectedVariantId: selectedVariantId(),
    });

  // The buy box is off screen while the sticky bar shows, so an add refused from
  // the bar scrolls back to the reason instead of looking like a dead button.
  const isStickyVisible = (): boolean => stickyBar !== null && stickyBar.getClientRects().length > 0;
  const reveal = (reason: HTMLElement | null, wasStickyVisible = isStickyVisible()): void => {
    if (wasStickyVisible) {
      reason?.scrollIntoView({ block: 'center' });
    }
  };
  const refuse = (message: string): void => {
    say(message);
    reveal(status);
  };

  const form = qs<HTMLFormElement>('[data-cb-form]', root);
  form?.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!currentStock.available) {
      return;
    }
    const key = selectedKey();
    let body: CartAddPayload | null = null;
    try {
      body = payloadFor(key);
    } catch {
      refuse('This kit is not open for online ordering yet. Use Find Your Car and we will take you to the right kit.');
      return;
    }
    if (body === null) {
      refuse(
        `This exact ${vehicle.label} kit is not open for online ordering yet. Call or email us and our Australian team will confirm and dispatch it today.`,
      );
      return;
    }
    adding = true;
    refreshStock();
    say('Adding your blades…');
    postCartAdd(body)
      .then(() => {
        adding = false;
        refreshStock();
        say('Added. Your blades are in the cart.');
        deps.refreshCart();
        deps.openCart();
      })
      .catch((error: unknown) => {
        adding = false;
        if (error instanceof CartError && error.status === 422) {
          const fromSticky = isStickyVisible();
          cartRejectedKey = key;
          refreshStock();
          reveal(oosPanel, fromSticky);
          return;
        }
        refreshStock();
        refuse('We could not add that kit just now. Please try again or email us and we will sort it today.');
      });
  });

  if (stickyBar !== null && addButton !== null) {
    onClick(stickyAdd, () => {
      addButton.click();
    });
    // The root reaches far below the screen, so the button only stops
    // intersecting once it is above the top edge. With the plain viewport, a jump
    // from above the button to below it would never fire the observer.
    new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (entry !== undefined) {
          addButtonAbove = !entry.isIntersecting && entry.boundingClientRect.bottom < 0;
          syncStickyBar();
        }
      },
      { rootMargin: '0px 0px 100000px 0px' },
    ).observe(addButton);
  }

  // The fitting-guide modal: opened from the video tile, closed by its button,
  // the backdrop or Escape (the dialog element handles Escape itself).
  const modal = qs<HTMLDialogElement>('[data-cb-video-modal]');
  const openVideo = qs<HTMLElement>('[data-cb-video-open]');
  if (modal !== null && openVideo !== null && typeof modal.showModal === 'function') {
    onClick(openVideo, () => {
      modal.showModal();
    });
    onClick(qs<HTMLElement>('[data-cb-video-close]'), () => {
      modal.close();
    });
    modal.addEventListener('click', (event) => {
      if (event.target === modal) {
        modal.close();
      }
    });
  }

  // The chooser starts on its first kit, so paint that pick slip from the
  // chooser itself, then let the blade style add its own line.
  renderPickSlipInto(view, selectedKey());
  applyBladeStyle(bladeStyle);
}

/** Rewrite the warehouse pick slip for one kit, so it always matches the chooser. */
function renderPickSlipInto(view: KitView, key: KitKey, style: BladeStyle = 'standard'): void {
  const body = qs<HTMLElement>('[data-cb-pick-slip-body]');
  if (body === null) {
    return;
  }
  const kit = view.kits.find((entry) => entry.key === key) ?? view.kits[0];
  const lines = kit === undefined ? view.lines : view.lines.filter((line) => kit.skus.includes(line.sku));
  body.replaceChildren(
    renderPickSlip({ ...view, lines }),
    make('p', { class: 'cb-pickslip__style', text: pickSlipStyleLine(style) }),
    make('p', {
      class: 'cb-pickslip__total',
      text: `Kit subtotal ${money(kit?.aud ?? 0)} AUD`,
    }),
  );
}
