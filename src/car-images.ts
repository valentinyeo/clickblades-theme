/**
 * Car photography for the header search, the finder and the car page.
 *
 * The shop can show a real front-three-quarter photo of the shopper's car when
 * the merchant pastes a CarImages API key into the theme settings. With no key,
 * or when a photo fails to load, the same tile shows a clean inline silhouette
 * drawn from the token sheet, so the layout never collapses and no customer
 * ever sees a broken image.
 */

import { make } from './dom.ts';
import type { VehicleFitment } from './types.ts';

/** One car photo request. */
export interface CarImageRequest {
  readonly make: string;
  readonly model: string;
  readonly year: number;
  readonly key: string;
  readonly width?: number;
}

const CAR_IMAGE_ENDPOINT = 'https://carimagesapi.com/image';
const CAR_IMAGE_META = 'cb-car-images-key';
const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Read the key the layout published. The key is public by design: it only
 * spends photo calls, never store money or customer data.
 */
export function readCarImagesKey(root: ParentNode = document): string {
  const meta = root.querySelector<HTMLMetaElement>(`meta[name="${CAR_IMAGE_META}"]`);
  return meta === null ? '' : meta.content.trim();
}

/**
 * Build the front-three-quarter photo URL, or null when no key is set.
 * Years are quoted as the last model year of the fitment range, because the
 * photo service keys on a single year rather than a span.
 */
export function buildCarImageUrl(request: CarImageRequest): string | null {
  const key = request.key.trim();
  if (key === '') {
    return null;
  }
  const width = Math.max(1, Math.round(request.width ?? 400));
  const pairs: readonly (readonly [string, string])[] = [
    ['make', request.make],
    ['model', request.model],
    ['year', String(Math.round(request.year))],
    ['view', 'front34'],
    ['width', String(width)],
    ['format', 'webp'],
    ['key', key],
  ];
  const query = pairs.map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('&');
  return `${CAR_IMAGE_ENDPOINT}?${query}`;
}

/** The photo URL for a fitment, quoted at its newest model year. */
export function vehicleImageUrl(vehicle: VehicleFitment, key: string, width = 400): string | null {
  return buildCarImageUrl({
    make: vehicle.make,
    model: vehicle.model,
    year: vehicle.yearTo,
    key,
    width,
  });
}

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

/**
 * A front-three-quarter car silhouette built from two shapes and two wheels.
 * Every colour is a token or currentColor, so the drawing follows the palette
 * and the linter has no literal colour to catch.
 */
export function carSilhouette(label: string): SVGSVGElement {
  const svg = svgNode('svg', {
    class: 'cb-car-thumb__svg',
    viewBox: '0 0 160 80',
    role: 'img',
    'aria-label': `${label} silhouette`,
    focusable: 'false',
  });
  svg.append(
    svgNode('ellipse', {
      cx: '80',
      cy: '70',
      rx: '62',
      ry: '5',
      fill: 'var(--cb-blue-soft)',
    }),
    svgNode('path', {
      d: 'M14 60c1-8 6-12 14-13l16-2 10-12c3-4 8-6 13-6h20c7 0 12 2 16 7l9 11 16 3c8 2 12 7 12 14v2H14z',
      fill: 'currentColor',
    }),
    svgNode('path', {
      d: 'M58 32l7-8c2-2 5-3 8-3h15c4 0 7 1 10 4l6 7z',
      fill: 'var(--cb-surface)',
      opacity: '0.9',
    }),
    svgNode('path', {
      d: 'M94 21v11',
      stroke: 'currentColor',
      'stroke-width': '2',
      'stroke-linecap': 'round',
      opacity: '0.5',
    }),
    svgNode('circle', { cx: '46', cy: '60', r: '10', fill: 'currentColor' }),
    svgNode('circle', { cx: '46', cy: '60', r: '4', fill: 'var(--cb-surface)' }),
    svgNode('circle', { cx: '118', cy: '60', r: '10', fill: 'currentColor' }),
    svgNode('circle', { cx: '118', cy: '60', r: '4', fill: 'var(--cb-surface)' }),
  );
  return svg;
}

/**
 * One car thumbnail: a real photo when the merchant set a key, otherwise the
 * silhouette. A photo that fails to load swaps itself for the silhouette in
 * place, so a bad key or a missing model never leaves a broken tile.
 *
 * `eager` is for the one photo a shopper sees without scrolling, the vehicle
 * card on a car page. Everywhere else, such as the header search dropdown and
 * the step 3 generation list, the photo stays lazy so a list of ten cars does
 * not spend ten photo calls before anyone looks at them.
 */
export function createCarThumb(
  vehicle: VehicleFitment,
  key: string,
  width = 240,
  eager = false,
): HTMLElement {
  const container = make('div', {
    class: 'cb-car-thumb',
    attrs: { 'data-cb-car-thumb-size': String(width) },
  });
  const url = vehicleImageUrl(vehicle, key, width);
  if (url === null) {
    container.append(carSilhouette(vehicle.label));
    return container;
  }
  const height = Math.round(width * 0.5);
  const image = make('img', {
    class: 'cb-car-thumb__image',
    attrs: {
      src: url,
      alt: vehicle.label,
      width: String(width),
      height: String(height),
      loading: eager ? 'eager' : 'lazy',
      ...(eager ? { fetchpriority: 'high' } : {}),
      decoding: 'async',
    },
  });
  if (eager) {
    // The attribute is the contract for the browser; the property is what a
    // reader of the DOM sees, and both must say the same thing.
    image.fetchPriority = 'high';
  }
  image.addEventListener(
    'error',
    () => {
      image.replaceWith(carSilhouette(vehicle.label));
    },
    { once: true },
  );
  container.append(image);
  return container;
}
