/**
 * Header car search.
 *
 * The shop's header carries one search icon that opens one search box. The box
 * matches every mapped vehicle in the shipped fitment index on make, model,
 * series, body and model year, shows
 * the exact blade sizes before a click, and sends the shopper straight to that
 * car's live page. Before any products are imported that page is the search
 * template reading `?car=<fitment id>`, so the link never waits on catalogue
 * work.
 */

import { createCarThumb, readCarImagesKey } from './car-images.ts';
import { make, onClick, qs, show } from './dom.ts';
import { buildKitView, sizeSummary } from './kit.ts';
import { previewPageHref } from './preview.ts';
import { isVehicleOutOfStock, readStockConfig } from './stock.ts';
import type { StockConfig } from './stock.ts';
import type { FitmentIndex, VehicleFitment } from './types.ts';

/** How many matches the dropdown shows at once. */
export const MAX_HEADER_RESULTS = 8;

/** The shortest term worth searching on. One letter matches everything. */
const MIN_TERM_LENGTH = 2;

const THUMB_WIDTH = 96;

/** Lowercase a phrase into space-separated words, so `CX-5` meets `cx 5`. */
export function normaliseTerm(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function vehicleText(vehicle: VehicleFitment): string {
  return normaliseTerm(
    [vehicle.make, vehicle.model, vehicle.series, vehicle.body].filter((part) => part !== '').join(' '),
  );
}

function matchesTerm(vehicle: VehicleFitment, tokens: readonly string[], text: string): boolean {
  const words = text.split(' ');
  return tokens.every((token) => {
    if (/^\d{4}$/.test(token)) {
      const year = Number.parseInt(token, 10);
      return year >= vehicle.yearFrom && year <= vehicle.yearTo;
    }
    // Whole words only below three letters, so `BMW 2 Series` never pulls in a
    // 3 Series whose code happens to contain a 2. Longer words also match as a
    // prefix, which is what makes typeahead feel live.
    return words.some(
      (word) => word === token || (token.length >= 3 && word.startsWith(token)),
    );
  });
}

/**
 * Rank one vehicle against the query. 0 means the make and model are exactly
 * what was typed, 3 means the words appear somewhere else in the name.
 */
function rankOf(vehicle: VehicleFitment, term: string, text: string): number {
  const identity = normaliseTerm(`${vehicle.make} ${vehicle.model}`);
  if (identity === term) {
    return 0;
  }
  if (identity.startsWith(term)) {
    return 1;
  }
  return text.startsWith(term) ? 2 : 3;
}

/**
 * Every vehicle matching a free-text query, best first: the exact make and
 * model, then prefixes, then newer model years. Year words filter the fitment's
 * model-year range instead of matching text, so `RAV4 2021` finds the RAV4
 * generation that was on sale in 2021.
 */
export function matchVehicles(
  index: FitmentIndex,
  query: string,
  limit = MAX_HEADER_RESULTS,
): VehicleFitment[] {
  const term = normaliseTerm(query);
  if (term.length < MIN_TERM_LENGTH) {
    return [];
  }
  const tokens = term.split(' ').filter((token) => token !== '');
  const scored: { vehicle: VehicleFitment; rank: number }[] = [];
  for (const vehicle of index.vehicles) {
    const text = vehicleText(vehicle);
    if (!matchesTerm(vehicle, tokens, text)) {
      continue;
    }
    scored.push({ vehicle, rank: rankOf(vehicle, term, text) });
  }
  scored.sort(
    (a, b) =>
      a.rank - b.rank ||
      b.vehicle.yearTo - a.vehicle.yearTo ||
      b.vehicle.yearFrom - a.vehicle.yearFrom ||
      a.vehicle.label.localeCompare(b.vehicle.label),
  );
  return scored.slice(0, Math.max(0, limit)).map((entry) => entry.vehicle);
}

function resultRow(
  index: FitmentIndex,
  vehicle: VehicleFitment,
  key: string,
  stockConfig: StockConfig,
): HTMLElement {
  const summary = sizeSummary(buildKitView(index, vehicle));
  const button = make('button', {
    class: 'cb-header-result',
    attrs: { type: 'button', 'data-cb-header-pick': vehicle.id },
  });
  button.append(
    createCarThumb(vehicle, key, THUMB_WIDTH),
    make('span', {
      class: 'cb-header-result__body',
      children: [
        make('span', { class: 'cb-header-result__name', text: vehicle.label }),
        make('span', { class: 'cb-header-result__sizes', text: summary }),
        ...(isVehicleOutOfStock(vehicle, stockConfig)
          ? [make('span', { class: 'cb-badge cb-badge--oos', text: 'Out of stock' })]
          : []),
      ],
    }),
  );
  return make('li', { class: 'cb-header-result__item', children: [button] });
}

function arrowNav(event: KeyboardEvent, buttons: readonly HTMLButtonElement[]): void {
  const current = document.activeElement;
  const at = buttons.findIndex((button) => button === current);
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    (buttons[at + 1] ?? buttons[0])?.focus();
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    (buttons[at - 1] ?? buttons[buttons.length - 1])?.focus();
  }
}

/**
 * Mount the header search when its markup is on the page. Safe to call more
 * than once: the form carries a mount flag.
 */
export function mountHeaderSearch(index: FitmentIndex): void {
  const form = qs<HTMLFormElement>('[data-cb-header-search]');
  const input = qs<HTMLInputElement>('[data-cb-header-input]');
  const list = qs<HTMLElement>('[data-cb-header-results]');
  if (form === null || input === null || list === null || form.dataset['cbMounted'] === 'true') {
    return;
  }
  form.dataset['cbMounted'] = 'true';

  const key = readCarImagesKey();
  const stockConfig = readStockConfig();
  let shown: readonly VehicleFitment[] = [];

  const close = (): void => {
    shown = [];
    list.replaceChildren();
    show(list, false);
  };

  const open = (query: string): void => {
    const matches = matchVehicles(index, query);
    shown = matches;
    if (matches.length === 0) {
      close();
      return;
    }
    list.replaceChildren(...matches.map((vehicle) => resultRow(index, vehicle, key, stockConfig)));
    show(list, true);
  };

  const go = (vehicle: VehicleFitment): void => {
    close();
    input.value = '';
    window.location.assign(previewPageHref(vehicle));
  };

  input.addEventListener('input', () => {
    open(input.value);
  });
  input.addEventListener('focus', () => {
    if (input.value.trim().length >= MIN_TERM_LENGTH) {
      open(input.value);
    }
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      close();
      return;
    }
    if (event.key === 'ArrowDown') {
      const first = qs<HTMLButtonElement>('button', list);
      if (first !== null) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  list.addEventListener('keydown', (event) => {
    const buttons = [...list.querySelectorAll<HTMLButtonElement>('button')];
    if (event.key === 'Escape') {
      input.focus();
      close();
      return;
    }
    arrowNav(event, buttons);
  });

  onClick(list, (event) => {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    const button = target.closest<HTMLElement>('[data-cb-header-pick]');
    if (button === null) {
      return;
    }
    const vehicle = shown.find((entry) => entry.id === button.dataset['cbHeaderPick']);
    if (vehicle !== undefined) {
      go(vehicle);
    }
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const term = input.value.trim();
    if (term === '') {
      window.location.assign('/search');
      return;
    }
    const matches = matchVehicles(index, term);
    const only = matches.length === 1 ? matches[0] : undefined;
    if (only !== undefined) {
      go(only);
      return;
    }
    close();
    window.location.assign(`/search?q=${encodeURIComponent(term)}`);
  });

  // A click anywhere else closes the dropdown, the way every search box does.
  document.addEventListener('click', (event) => {
    const target = event.target;
    if (target instanceof Node && (form.contains(target) || list.contains(target))) {
      return;
    }
    close();
  });
}

/**
 * Mount the header search icon. The search row under the header starts hidden
 * in the markup, so the page never shifts. The icon opens it and focuses the
 * box in the same tap, which is what makes a phone raise its keyboard. The
 * close button, Escape and a second tap on the icon put it away again. It
 * needs no fitment index, so the row opens while the index is still loading.
 */
export function mountHeaderSearchToggle(): void {
  const toggle = qs<HTMLButtonElement>('[data-cb-header-search-toggle]');
  const panel = qs<HTMLElement>('[data-cb-header-search-panel]');
  const input = qs<HTMLInputElement>('[data-cb-header-input]');
  if (toggle === null || panel === null || input === null || toggle.dataset['cbMounted'] === 'true') {
    return;
  }
  toggle.dataset['cbMounted'] = 'true';
  const results = qs<HTMLElement>('[data-cb-header-results]');

  const isOpen = (): boolean => !panel.hidden;

  const setOpen = (open: boolean, returnFocus: boolean): void => {
    show(panel, open);
    toggle.setAttribute('aria-expanded', String(open));
    if (open) {
      input.focus();
      return;
    }
    results?.replaceChildren();
    show(results, false);
    if (returnFocus) {
      toggle.focus();
    }
  };

  onClick(toggle, () => {
    setOpen(!isOpen(), false);
  });
  onClick(qs<HTMLButtonElement>('[data-cb-header-search-close]', panel), () => {
    setOpen(false, true);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isOpen()) {
      setOpen(false, true);
    }
  });
}
