/**
 * Vehicle finder.
 *
 * One component mounts everywhere the shop asks a customer for their car: the
 * homepage hero and the Shop by Make page. Make, model and year come from the
 * shipped fitment index, the search box matches every mapped vehicle, and the
 * result panel shows the exact blades before anything is added to the cart.
 */

import { createCarThumb, readCarImagesKey } from './car-images.ts';
import { make, money, onClick, qs, qsa, setData, show } from './dom.ts';
import { findVehicles, listMakes, listModels, listYears } from './fitment.ts';
import { buildKitView, kitCall, sizeSummary } from './kit.ts';
import type { KitView } from './kit.ts';
import { previewPageHref } from './preview.ts';
import type { FitmentIndex, VehicleFitment } from './types.ts';

/** What the finder needs from the rest of the page. */
export interface FinderDeps {
  /** Add a kit and open the cart drawer. Resolves when the request settles. */
  readonly addKit: (vehicle: VehicleFitment, includeRear: boolean) => Promise<void>;
  /** Called when a kit cannot be bought yet, with a plain explanation. */
  readonly onError: (message: string) => void;
}

/** The event a makes grid fires to preselect a make in the finder. */
export const FIND_MAKE_EVENT = 'cb:find-make';

interface Suggestion {
  readonly label: string;
  readonly make: string;
  readonly model: string;
}

function newestOf(vehicles: readonly VehicleFitment[]): VehicleFitment | null {
  const sorted = vehicles
    .slice()
    .sort((a, b) => b.yearTo - a.yearTo || b.yearFrom - a.yearFrom || a.label.localeCompare(b.label));
  return sorted[0] ?? null;
}

function fillSelect(select: HTMLSelectElement, values: readonly string[], placeholder: string): void {
  const blank = make('option', { text: placeholder, attrs: { value: '' } });
  select.replaceChildren(
    blank,
    ...values.map((value) => make('option', { text: value, attrs: { value } })),
  );
}

function selectLabel(text: string, control: HTMLElement): HTMLLabelElement {
  return make('label', {
    class: 'cb-field',
    children: [make('span', { class: 'cb-field__label', text }), control],
  });
}

/** Render the matched kit into the result panel. */
function renderResult(index: FitmentIndex, view: KitView, deps: FinderDeps): HTMLElement {
  const { vehicle } = view;
  const frontKit = view.kits[0];
  const fullKit = view.kits.find((entry) => entry.key === 'front-rear');
  const note = make('p', { class: 'cb-finder__note' });
  const notice = make('p', { class: 'cb-note cb-note--warn cb-finder__notice' });

  const lineItems = view.lines.map((entry) =>
    make('li', {
      class: 'cb-kit__line',
      children: [
        make('span', { class: 'cb-kit__pos', text: entry.position }),
        make('span', { class: 'cb-kit__size', text: `${String(entry.sizeIn)} in / ${String(entry.mm)} mm` }),
        make('code', { class: 'cb-kit__sku', text: entry.sku }),
        make('span', {
          class: entry.needsStaffCheck ? 'cb-badge cb-badge--warn' : 'cb-badge',
          text: entry.adaptorLabel,
        }),
      ],
    }),
  );

  const addButton = (label: string, includeRear: boolean): HTMLElement => {
    const button = make('button', {
      class: 'cb-btn cb-btn--primary',
      text: label,
      attrs: { type: 'button' },
    });
    button.addEventListener('click', () => {
      button.setAttribute('disabled', '');
      note.textContent = 'Adding your blades…';
      deps
        .addKit(vehicle, includeRear)
        .then(() => {
          note.textContent = 'Added. Your blades are in the cart.';
        })
        .catch(() => {
          note.textContent = 'We could not add that kit. Call or email us and we will sort it today.';
        })
        .finally(() => {
          button.removeAttribute('disabled');
        });
    });
    return button;
  };

  const actions = make('div', { class: 'cb-kit__actions' });
  if (view.bound) {
    if (frontKit !== undefined) {
      actions.append(addButton(`Add ${frontKit.label} · ${money(frontKit.aud)}`, false));
    }
    if (fullKit !== undefined) {
      actions.append(
        make('button', {
          class: 'cb-btn cb-btn--secondary',
          text: `Add ${fullKit.label} · ${money(fullKit.aud)}`,
          attrs: { type: 'button', 'data-cb-add-rear': 'true' },
        }),
      );
      const full = actions.lastElementChild;
      if (full instanceof HTMLElement) {
        full.addEventListener('click', () => {
          deps.addKit(vehicle, true).catch(() => {
            note.textContent = 'We could not add that kit. Call or email us and we will sort it today.';
          });
        });
      }
    }
  } else {
    // The blades have no Shopify variant yet, so only a handle the store really
    // published becomes a product link. Everything else keeps the exact sizes
    // on screen and asks for the order, because a guessed handle is a 404.
    const call = kitCall(index, view);
    if (call !== null) {
      actions.append(
        make('a', {
          class: 'cb-btn cb-btn--primary',
          text: call.label,
          attrs: { href: call.href },
        }),
      );
      if (call.kind === 'request') {
        notice.textContent = call.notice;
      }
    }
  }

  if (frontKit !== undefined) {
    note.textContent = `From ${money(frontKit.aud)} AUD, delivered in Australia.`;
  }

  // Every car has a live page at `/search?car=<id>`, product import or not, so
  // the shopper can always open the full product page from the finder result.
  const fullPage = make('a', {
    class: 'cb-btn cb-btn--primary cb-kit__full-page',
    text: 'View Full Product Page',
    attrs: { href: previewPageHref(vehicle), 'data-cb-full-page': vehicle.id },
  });

  const card = make('div', {
    class: 'cb-kit',
    children: [
      make('p', { class: 'cb-eyebrow', text: 'Exact fit' }),
      make('h3', { class: 'cb-kit__title', text: vehicle.label }),
      make('p', { class: 'cb-kit__sizes', text: sizeSummary(view) }),
      make('ul', { class: 'cb-kit__lines', children: lineItems }),
      view.staffCheck
        ? make('p', {
            class: 'cb-note cb-note--warn',
            text: 'Our team confirms this adaptor before the order ships, at no extra cost.',
          })
        : null,
      actions,
      fullPage,
      note,
      notice.textContent === '' ? null : notice,
    ],
  });
  return card;
}

/**
 * Show a plain failure message inside every finder on the page.
 * The cart drawer can be closed, so a load failure has to land where the
 * customer is already looking: the finder itself.
 */
export function showFinderStatus(message: string): void {
  for (const status of qsa<HTMLElement>('[data-cb-status]')) {
    status.textContent = message;
    show(status, true);
  }
}

/** Mount every finder on the page. Safe to call more than once. */
export function mountFinder(index: FitmentIndex, deps: FinderDeps): void {
  const suggestions: Suggestion[] = [];
  const seen = new Set<string>();
  for (const vehicle of index.vehicles) {
    const label = `${vehicle.make} ${vehicle.model}`;
    if (seen.has(label)) {
      continue;
    }
    seen.add(label);
    suggestions.push({ label, make: vehicle.make, model: vehicle.model });
  }
  suggestions.sort((a, b) => a.label.localeCompare(b.label));
  const makes = listMakes(index);

  for (const root of qsa<HTMLElement>('[data-cb-finder]')) {
    if (root.dataset['cbMounted'] === 'true') {
      continue;
    }
    setData(root, 'cbMounted', 'true');

    const makeSelect = qs<HTMLSelectElement>('[data-cb-make]', root);
    const modelSelect = qs<HTMLSelectElement>('[data-cb-model]', root);
    const yearSelect = qs<HTMLSelectElement>('[data-cb-year]', root);
    const result = qs<HTMLElement>('[data-cb-result]', root);
    const search = qs<HTMLInputElement>('[data-cb-search]', root);
    const list = qs<HTMLElement>('[data-cb-suggestions]', root);
    const form = qs<HTMLFormElement>('[data-cb-finder-form]', root);
    const yearVisual = qs<HTMLElement>('[data-cb-year-visual]', root);
    const carImageKey = readCarImagesKey();

    if (makeSelect === null || modelSelect === null || yearSelect === null || result === null) {
      continue;
    }

    const makePlaceholder = makeSelect.dataset['cbPlaceholder'] ?? 'Make';
    const modelPlaceholder = modelSelect.dataset['cbPlaceholder'] ?? 'Model';
    const yearPlaceholder = yearSelect.dataset['cbPlaceholder'] ?? 'Year';

    const clearResult = (): void => {
      show(result, false);
      result.replaceChildren();
    };

    const showVehicle = (vehicle: VehicleFitment | null): void => {
      if (vehicle === null) {
        clearResult();
        return;
      }
      result.replaceChildren(renderResult(index, buildKitView(index, vehicle), deps));
      show(result, true);
    };

    const fillModels = (makeName: string, modelName: string): void => {
      const models = makeName === '' ? [] : listModels(index, makeName);
      fillSelect(modelSelect, models, modelPlaceholder);
      if (modelName !== '' && models.includes(modelName)) {
        modelSelect.value = modelName;
      }
    };

    const fillYears = (year: string): void => {
      const years = modelSelect.value === '' ? [] : listYears(index, makeSelect.value, modelSelect.value);
      fillSelect(yearSelect, years.map(String), yearPlaceholder);
      if (year !== '' && years.map(String).includes(year)) {
        yearSelect.value = year;
      }
      renderGenerations();
    };

    /**
     * The visual step 3 list: every generation on sale for the chosen model,
     * newest first, each with its car thumbnail on the right. Clicking a row
     * picks that exact car and skips the year dropdown entirely.
     */
    const renderGenerations = (): void => {
      if (yearVisual === null) {
        return;
      }
      if (makeSelect.value === '' || modelSelect.value === '') {
        yearVisual.replaceChildren();
        show(yearVisual, false);
        return;
      }
      const generations = findVehicles(index, {
        make: makeSelect.value,
        model: modelSelect.value,
      })
        .slice()
        .sort(
          (a, b) =>
            b.yearTo - a.yearTo || b.yearFrom - a.yearFrom || a.label.localeCompare(b.label),
        );
      if (generations.length === 0) {
        yearVisual.replaceChildren();
        show(yearVisual, false);
        return;
      }
      yearVisual.replaceChildren(
        ...generations.map((vehicle) => {
          const button = make('button', {
            class: 'cb-generation',
            attrs: { type: 'button', 'data-cb-generation': vehicle.id },
          });
          button.append(
            make('span', {
              class: 'cb-generation__body',
              children: [
                make('span', { class: 'cb-generation__name', text: vehicle.label }),
                make('span', {
                  class: 'cb-generation__sizes',
                  text: sizeSummary(buildKitView(index, vehicle)),
                }),
              ],
            }),
            createCarThumb(vehicle, carImageKey, 96),
          );
          button.addEventListener('click', () => {
            selectGeneration(vehicle);
          });
          return make('li', { class: 'cb-generation__item', children: [button] });
        }),
      );
      show(yearVisual, true);
    };

    const selectGeneration = (vehicle: VehicleFitment): void => {
      const years = [...yearSelect.options].map((option) => option.value);
      const newest = String(vehicle.yearTo);
      if (years.includes(newest)) {
        yearSelect.value = newest;
      }
      showVehicle(vehicle);
      result.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };

    fillSelect(makeSelect, makes, makePlaceholder);
    fillSelect(modelSelect, [], modelPlaceholder);
    fillSelect(yearSelect, [], yearPlaceholder);
    renderGenerations();

    makeSelect.addEventListener('change', () => {
      fillModels(makeSelect.value, '');
      fillYears('');
      clearResult();
    });
    modelSelect.addEventListener('change', () => {
      fillYears('');
      clearResult();
    });
    yearSelect.addEventListener('change', () => {
      const year = Number.parseInt(yearSelect.value, 10);
      showVehicle(
        newestOf(
          findVehicles(index, {
            make: makeSelect.value,
            model: modelSelect.value,
            year: Number.isNaN(year) ? null : year,
          }),
        ),
      );
    });

    form?.addEventListener('submit', (event) => {
      event.preventDefault();
      const year = Number.parseInt(yearSelect.value, 10);
      showVehicle(
        newestOf(
          findVehicles(index, {
            make: makeSelect.value,
            model: modelSelect.value,
            year: Number.isNaN(year) ? null : year,
          }),
        ),
      );
      result.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });

    const choose = (makeName: string, modelName: string, year = ''): void => {
      if (!makes.includes(makeName)) {
        return;
      }
      makeSelect.value = makeName;
      fillModels(makeName, modelName);
      fillYears(year);
      const chosen = Number.parseInt(yearSelect.value, 10);
      showVehicle(
        newestOf(
          findVehicles(index, {
            make: makeName,
            model: modelSelect.value,
            year: Number.isNaN(chosen) ? null : chosen,
          }),
        ),
      );
    };

    if (search !== null && list !== null) {
      const hideList = (): void => {
        list.replaceChildren();
        show(list, false);
      };
      search.addEventListener('input', () => {
        const term = search.value.trim().toLowerCase();
        list.replaceChildren();
        if (term.length < 2) {
          hideList();
          return;
        }
        const matches = suggestions
          .filter((entry) => entry.label.toLowerCase().includes(term))
          .slice(0, 8);
        if (matches.length === 0) {
          hideList();
          return;
        }
        list.append(
          ...matches.map((entry) =>
            make('li', {
              children: [
                make('button', {
                  class: 'cb-suggestion',
                  text: entry.label,
                  attrs: { type: 'button', 'data-cb-make-pick': entry.make, 'data-cb-model-pick': entry.model },
                }),
              ],
            }),
          ),
        );
        show(list, true);
      });
      onClick(list, (event) => {
        const target = event.target;
        if (!(target instanceof Element)) {
          return;
        }
        const button = target.closest<HTMLElement>('[data-cb-make-pick]');
        if (button === null) {
          return;
        }
        search.value = '';
        hideList();
        choose(button.dataset['cbMakePick'] ?? '', button.dataset['cbModelPick'] ?? '');
        result.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    }

    for (const chip of qsa<HTMLElement>('[data-cb-chip]', root)) {
      onClick(chip, () => {
        choose(chip.dataset['cbMake'] ?? '', chip.dataset['cbModel'] ?? '');
        result.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    }

    document.addEventListener(FIND_MAKE_EVENT, (event) => {
      if (!(event instanceof CustomEvent)) {
        return;
      }
      const detail: unknown = event.detail;
      if (typeof detail !== 'object' || detail === null) {
        return;
      }
      const makeName = Reflect.get(detail, 'make');
      const modelName = Reflect.get(detail, 'model');
      choose(typeof makeName === 'string' ? makeName : '', typeof modelName === 'string' ? modelName : '');
      root.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    if (root.dataset['cbReadParams'] === 'true') {
      const params = new URLSearchParams(window.location.search);
      const wantedMake = params.get('make') ?? '';
      const wantedModel = params.get('model') ?? '';
      if (wantedMake !== '') {
        choose(wantedMake, wantedModel);
      }
    }
  }
}
