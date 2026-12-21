/**
 * Vehicle finder.
 *
 * One component mounts everywhere the shop asks a customer for their car: the
 * homepage hero and the Shop by Make page. The three dropdowns and the search
 * box narrow the shop to one car, and choosing that car opens its live product
 * page at `/search?car=<id>`. The finder never draws its own copy of the kit:
 * sizes, adaptors and the buy buttons already live on that page, so the card
 * stays one screen tall and no shopper reads the same car twice.
 */

import { createCarThumb, readCarImagesKey } from './car-images.ts';
import { make, onClick, prefersReducedMotion, qs, qsa, setData, show } from './dom.ts';
import { findVehicles, listMakes, listModels, listYears } from './fitment.ts';
import { buildKitView, sizeSummary } from './kit.ts';
import { previewPageHref } from './preview.ts';
import { isVehicleOutOfStock, readStockConfig } from './stock.ts';
import type { FitmentIndex, VehicleFitment } from './types.ts';

/** What the finder needs from the rest of the page. */
export interface FinderDeps {
  /**
   * Open one car page. Defaults to a real navigation. It is injectable so a
   * test can read the href without loading a page, and so the finder keeps one
   * door to the product page instead of one per control.
   */
  readonly navigate?: (href: string) => void;
}

/** The event a makes grid fires to preselect a make in the finder. */
export const FIND_MAKE_EVENT = 'cb:find-make';

/** What a shopper sees when the form has nothing to look up yet. */
const NEEDS_MAKE_AND_MODEL = 'Choose your make and model first.';

/** What the form says when a real make and model has no fitment. */
const NO_FITMENT = 'No blades listed for that car yet. Call or email us and we will match them today.';

/**
 * What make, model and year add up to, decided before anything is drawn.
 *
 * `vehicle` is the one the finder can open straight away. `generations` means
 * more than one car still fits, so the shopper picks the exact one from the
 * step 3 list instead of the finder guessing a trim.
 */
export type FinderChoice =
  | { readonly kind: 'vehicle'; readonly vehicle: VehicleFitment; readonly vehicles: readonly VehicleFitment[] }
  | { readonly kind: 'generations'; readonly vehicles: readonly VehicleFitment[] }
  | { readonly kind: 'needs-choice' }
  | { readonly kind: 'none' };

/** One answer for the year picker and the submit button, so they never disagree. */
export function finderChoice(
  index: FitmentIndex,
  query: { readonly make: string; readonly model: string; readonly year: number | null },
): FinderChoice {
  if (query.make.trim() === '' || query.model.trim() === '') {
    return { kind: 'needs-choice' };
  }
  const vehicles = newestFirst(
    findVehicles(index, { make: query.make, model: query.model, year: query.year }),
  );
  const only = onlyMatch(vehicles);
  if (only !== null) {
    return { kind: 'vehicle', vehicle: only, vehicles };
  }
  return vehicles.length === 0 ? { kind: 'none' } : { kind: 'generations', vehicles };
}

interface Suggestion {
  readonly label: string;
  readonly make: string;
  readonly model: string;
}

/** Newest generation first, the order a shopper recognises their own car in. */
function newestFirst(vehicles: readonly VehicleFitment[]): VehicleFitment[] {
  return vehicles
    .slice()
    .sort(
      (a, b) =>
        b.yearTo - a.yearTo || b.yearFrom - a.yearFrom || a.label.localeCompare(b.label),
    );
}

/** The one car a choice points at, or null while more than one still fits. */
function onlyMatch(vehicles: readonly VehicleFitment[]): VehicleFitment | null {
  return vehicles.length === 1 ? (vehicles[0] ?? null) : null;
}

function fillSelect(select: HTMLSelectElement, values: readonly string[], placeholder: string): void {
  const blank = make('option', { text: placeholder, attrs: { value: '' } });
  select.replaceChildren(
    blank,
    ...values.map((value) => make('option', { text: value, attrs: { value } })),
  );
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
export function mountFinder(index: FitmentIndex, deps: FinderDeps = {}): void {
  const navigate =
    deps.navigate ??
    ((href: string): void => {
      window.location.assign(href);
    });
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
  const stockConfig = readStockConfig();

  for (const root of qsa<HTMLElement>('[data-cb-finder]')) {
    if (root.dataset['cbMounted'] === 'true') {
      continue;
    }
    setData(root, 'cbMounted', 'true');

    const makeSelect = qs<HTMLSelectElement>('[data-cb-make]', root);
    const modelSelect = qs<HTMLSelectElement>('[data-cb-model]', root);
    const yearSelect = qs<HTMLSelectElement>('[data-cb-year]', root);
    const status = qs<HTMLElement>('[data-cb-status]', root);
    const search = qs<HTMLInputElement>('[data-cb-search]', root);
    const list = qs<HTMLElement>('[data-cb-suggestions]', root);
    const form = qs<HTMLFormElement>('[data-cb-finder-form]', root);
    const yearVisual = qs<HTMLElement>('[data-cb-year-visual]', root);
    const carImageKey = readCarImagesKey();

    if (makeSelect === null || modelSelect === null || yearSelect === null) {
      continue;
    }

    const makePlaceholder = makeSelect.dataset['cbPlaceholder'] ?? 'Make';
    const modelPlaceholder = modelSelect.dataset['cbPlaceholder'] ?? 'Model';
    const yearPlaceholder = yearSelect.dataset['cbPlaceholder'] ?? 'Year';

    const say = (message: string): void => {
      if (status === null) {
        return;
      }
      status.textContent = message;
      show(status, message !== '');
    };

    /** One car, one page. The finder never renders a second copy of the kit. */
    const openVehicle = (vehicle: VehicleFitment): void => {
      say('');
      navigate(previewPageHref(vehicle));
    };

    /** What the three dropdowns add up to right now. */
    const currentChoice = (): FinderChoice => {
      const year = Number.parseInt(yearSelect.value, 10);
      return finderChoice(index, {
        make: makeSelect.value,
        model: modelSelect.value,
        year: Number.isNaN(year) ? null : year,
      });
    };

    /** The cars the step 3 list should show, empty until a make and model are on. */
    const generationsNow = (): readonly VehicleFitment[] => {
      const choice = currentChoice();
      return choice.kind === 'vehicle' || choice.kind === 'generations' ? choice.vehicles : [];
    };

    /**
     * Step 3: every generation on sale for the chosen model, newest first, each
     * with its car thumbnail on the right. Every row is a real link, so a tap,
     * a middle-click and a new tab all land on the same car page.
     */
    const renderGenerations = (vehicles: readonly VehicleFitment[] = generationsNow()): void => {
      if (yearVisual === null) {
        return;
      }
      if (vehicles.length === 0) {
        yearVisual.replaceChildren();
        show(yearVisual, false);
        return;
      }
      yearVisual.replaceChildren(
        ...vehicles.map((vehicle) =>
          make('li', {
            class: 'cb-generation__item',
            children: [
              make('a', {
                class: 'cb-generation',
                attrs: { href: previewPageHref(vehicle), 'data-cb-generation': vehicle.id },
                children: [
                  make('span', {
                    class: 'cb-generation__body',
                    children: [
                      make('span', { class: 'cb-generation__name', text: vehicle.label }),
                      make('span', {
                        class: 'cb-generation__sizes',
                        text: sizeSummary(buildKitView(index, vehicle)),
                      }),
                      ...(isVehicleOutOfStock(vehicle, stockConfig)
                        ? [make('span', { class: 'cb-badge cb-badge--oos', text: 'Out of stock' })]
                        : []),
                    ],
                  }),
                  createCarThumb(vehicle, carImageKey, 96),
                ],
              }),
            ],
          }),
        ),
      );
      show(yearVisual, true);
    };

    const fillModels = (makeName: string, modelName: string): void => {
      const models = makeName === '' ? [] : listModels(index, makeName);
      fillSelect(modelSelect, models, modelPlaceholder);
      if (modelName !== '' && models.includes(modelName)) {
        modelSelect.value = modelName;
      }
    };

    const fillYears = (): void => {
      const years = modelSelect.value === '' ? [] : listYears(index, makeSelect.value, modelSelect.value);
      fillSelect(yearSelect, years.map(String), yearPlaceholder);
      renderGenerations();
    };

    fillSelect(makeSelect, makes, makePlaceholder);
    fillSelect(modelSelect, [], modelPlaceholder);
    fillSelect(yearSelect, [], yearPlaceholder);
    renderGenerations();

    makeSelect.addEventListener('change', () => {
      fillModels(makeSelect.value, '');
      fillYears();
      say('');
    });
    modelSelect.addEventListener('change', () => {
      fillYears();
      say('');
    });
    yearSelect.addEventListener('change', () => {
      say('');
      const choice = currentChoice();
      if (choice.kind === 'vehicle') {
        openVehicle(choice.vehicle);
        return;
      }
      // Several generations share this year, so the list narrows to them and
      // the shopper picks the exact one instead of us guessing.
      renderGenerations(choice.kind === 'generations' ? choice.vehicles : []);
    });

    form?.addEventListener('submit', (event) => {
      event.preventDefault();
      const choice = currentChoice();
      if (choice.kind === 'needs-choice') {
        say(NEEDS_MAKE_AND_MODEL);
        (makeSelect.value === '' ? makeSelect : modelSelect).focus();
        return;
      }
      say('');
      if (choice.kind === 'vehicle') {
        openVehicle(choice.vehicle);
        return;
      }
      if (choice.kind === 'none') {
        say(NO_FITMENT);
        return;
      }
      // A year was skipped and generations overlap, so show the cars instead of
      // opening one at random.
      renderGenerations(choice.vehicles);
      yearVisual?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
    });

    const choose = (makeName: string, modelName: string): void => {
      if (!makes.includes(makeName)) {
        return;
      }
      say('');
      makeSelect.value = makeName;
      fillModels(makeName, modelName);
      fillYears();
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
        const matched = suggestions
          .filter((entry) => entry.label.toLowerCase().includes(term))
          .slice(0, 8);
        if (matched.length === 0) {
          hideList();
          return;
        }
        list.append(
          ...matched.map((entry) =>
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
        yearVisual?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
      });
    }

    for (const chip of qsa<HTMLElement>('[data-cb-chip]', root)) {
      onClick(chip, () => {
        choose(chip.dataset['cbMake'] ?? '', chip.dataset['cbModel'] ?? '');
        yearVisual?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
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
      root.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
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
