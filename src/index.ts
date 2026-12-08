/**
 * Browser entry point for the Click Blades storefront.
 *
 * esbuild bundles this file into assets/cb-app.js. No other JavaScript runs on
 * the storefront: the theme linter fails any Liquid file that carries a raw
 * script tag. Everything here is defensive, because the shop can be viewed with
 * a stale cached index or with JavaScript half loaded.
 */

import { buildCartAdd, CartError } from './cart.ts';
import { assertIndexIntegrity, findVehicles, isFitmentIndex, listMakes, listModels, listYears } from './fitment.ts';
import type { CartAddResult, FitmentIndex, VehicleFitment } from './types.ts';

/** Where the compiled index lives. */
export const FITMENT_INDEX_URL = '/assets/cb-fitment-index.json';

/** Where Shopify accepts cart additions. */
export const CART_ADD_URL = '/cart/add.js';

/** The API exposed to the theme as window.ClickBlades. */
export interface ClickBladesApi {
  readonly findVehicles: typeof findVehicles;
  readonly listMakes: typeof listMakes;
  readonly listModels: typeof listModels;
  readonly listYears: typeof listYears;
  readonly buildCartAdd: typeof buildCartAdd;
  readonly loadIndex: () => Promise<FitmentIndex>;
  readonly addToCart: (vehicle: VehicleFitment, includeRear: boolean) => Promise<CartAddResult>;
}

declare global {
  interface Window {
    ClickBlades?: ClickBladesApi;
  }
}

let cachedIndex: FitmentIndex | null = null;

async function loadIndex(url: string = FITMENT_INDEX_URL): Promise<FitmentIndex> {
  if (cachedIndex !== null) {
    return cachedIndex;
  }
  const response = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!response.ok) {
    throw new Error(`fitment index request failed with ${String(response.status)}`);
  }
  const parsed: unknown = await response.json();
  if (!isFitmentIndex(parsed)) {
    throw new Error('fitment index has an unexpected shape');
  }
  assertIndexIntegrity(parsed);
  cachedIndex = parsed;
  return parsed;
}

async function addToCart(
  index: FitmentIndex,
  vehicle: VehicleFitment,
  includeRear: boolean,
): Promise<CartAddResult> {
  const result = buildCartAdd(index, vehicle, { includeRear });
  const response = await fetch(CART_ADD_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(result.payload),
  });
  if (!response.ok) {
    throw new CartError(
      'cart-rejected',
      `cart add rejected with ${String(response.status)}; the variants may not be imported yet`,
    );
  }
  refreshCartCount();
  return result;
}

function isCartCount(value: unknown): value is { item_count: number } {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'item_count') === 'number'
  );
}

function refreshCartCount(): void {
  const target = document.querySelector<HTMLElement>('[data-cb-cart-count]');
  if (target === null) {
    return;
  }
  fetch('/cart.js', { headers: { Accept: 'application/json' } })
    .then((response) => (response.ok ? response.json() : null))
    .then((cart: unknown) => {
      if (isCartCount(cart)) {
        target.textContent = String(cart.item_count);
      }
    })
    .catch(() => undefined);
}

interface PickerElements {
  readonly make: HTMLSelectElement;
  readonly model: HTMLSelectElement;
  readonly year: HTMLSelectElement;
  readonly status: HTMLElement;
}

function readPicker(form: HTMLFormElement): PickerElements | null {
  const make = form.querySelector<HTMLSelectElement>('[data-cb-make]');
  const model = form.querySelector<HTMLSelectElement>('[data-cb-model]');
  const year = form.querySelector<HTMLSelectElement>('[data-cb-year]');
  const status = form.querySelector<HTMLElement>('[data-cb-status]');
  if (make === null || model === null || year === null || status === null) {
    return null;
  }
  return { make, model, year, status };
}

function fillSelect(select: HTMLSelectElement, values: readonly string[], placeholder: string): void {
  select.replaceChildren();
  const blank = document.createElement('option');
  blank.value = '';
  blank.textContent = placeholder;
  select.append(blank);
  for (const value of values) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = value;
    select.append(option);
  }
}

/** Wire the vehicle picker when its markup is on the page. Safe to call twice. */
export function mountVehiclePicker(index: FitmentIndex): void {
  for (const form of document.querySelectorAll<HTMLFormElement>('[data-cb-fitment]')) {
    if (form.dataset['cbMounted'] === 'true') {
      continue;
    }
    form.dataset['cbMounted'] = 'true';
    const picker = readPicker(form);
    if (picker === null) {
      continue;
    }

    const makePlaceholder = picker.make.dataset['cbPlaceholder'] ?? '';
    const modelPlaceholder = picker.model.dataset['cbPlaceholder'] ?? '';
    const yearPlaceholder = picker.year.dataset['cbPlaceholder'] ?? '';

    fillSelect(picker.make, listMakes(index), makePlaceholder);
    picker.make.addEventListener('change', () => {
      fillSelect(picker.model, listModels(index, picker.make.value), modelPlaceholder);
      fillSelect(picker.year, [], yearPlaceholder);
      picker.status.textContent = '';
    });
    picker.model.addEventListener('change', () => {
      const years = listYears(index, picker.make.value, picker.model.value).map(String);
      fillSelect(picker.year, years, yearPlaceholder);
      picker.status.textContent = '';
    });
    picker.year.addEventListener('change', () => {
      const year = Number.parseInt(picker.year.value, 10);
      const found = findVehicles(index, {
        make: picker.make.value,
        model: picker.model.value,
        year: Number.isNaN(year) ? null : year,
      });
      const first = found[0];
      picker.status.textContent = first === undefined ? '' : first.label;
    });
  }
}

/** Register the global API and mount the picker when the DOM is ready. */
export function boot(): void {
  const api: ClickBladesApi = {
    findVehicles,
    listMakes,
    listModels,
    listYears,
    buildCartAdd,
    loadIndex: () => loadIndex(),
    addToCart: (vehicle, includeRear) => loadIndex().then((index) => addToCart(index, vehicle, includeRear)),
  };
  if (typeof window !== 'undefined') {
    window.ClickBlades = api;
  }
  if (typeof document === 'undefined') {
    return;
  }
  const start = (): void => {
    if (!document.querySelector('[data-cb-fitment]')) {
      return;
    }
    loadIndex()
      .then((index) => {
        mountVehiclePicker(index);
      })
      .catch(() => undefined);
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
}

boot();
