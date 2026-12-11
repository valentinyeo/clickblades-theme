/**
 * Browser entry point for the Click Blades storefront.
 *
 * esbuild bundles this file into assets/cb-app.js. No other JavaScript runs on
 * the storefront: the theme linter fails any Liquid file that carries a raw
 * script tag. Each surface mounts only when its markup is on the page, so one
 * bundle serves the homepage, the car kit page and the supporting templates.
 */

import { buildCartAdd } from './cart.ts';
import { loadFitmentIndex, postCartAdd, readIndexUrl } from './cart-api.ts';
import { createCartDrawer } from './cart-drawer.ts';
import { mountBlade3d } from './blade-3d.ts';
import { mountContact } from './contact.ts';
import { mountFinder, showFinderStatus } from './finder.ts';
import { findVehicles, listMakes, listModels, listYears } from './fitment.ts';
import { mountHeaderSearch } from './header-search.ts';
import { mountMakes } from './makes.ts';
import { mountProductPage } from './product-page.ts';
import type { CartAddResult, FitmentIndex, VehicleFitment } from './types.ts';

/** The API exposed to the theme and to anyone debugging the shop. */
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

/** True when the page carries a surface that reads the fitment index. */
function needsIndex(): boolean {
  return (
    document.querySelector(
      '[data-cb-finder],[data-cb-makes],[data-cb-product],[data-cb-header-search],[data-cb-car-preview-host]',
    ) !== null
  );
}

/**
 * The CDN URL the theme layout published for the fitment index.
 * Only Liquid knows it, so there is no fallback path to fall back to.
 */
function indexUrl(): string {
  const url = readIndexUrl();
  if (url === null) {
    throw new Error('the theme layout published no cb-fitment-index-url meta tag');
  }
  return url;
}

/**
 * Load the index through the published URL.
 *
 * Async on purpose: a layout that forgot the meta tag then fails through the
 * same rejected promise as a broken fetch, so the shopper sees the finder
 * status message instead of an uncaught error and an empty finder.
 */
async function loadIndex(): Promise<FitmentIndex> {
  return loadFitmentIndex(indexUrl());
}

/** Register the global API and mount every surface this page carries. */
export function boot(): void {
  if (typeof document === 'undefined') {
    return;
  }
  const drawer = createCartDrawer();
  // The 3D blade viewer and the contact form need no fitment index, so they
  // mount before the index gate and work on the home page and the contact page.
  const blade3d = mountBlade3d();
  mountContact();

  const addKit = async (vehicle: VehicleFitment, includeRear: boolean): Promise<void> => {
    const index = await loadIndex();
    const result = buildCartAdd(index, vehicle, { includeRear });
    await postCartAdd(result.payload);
    drawer.refresh();
    drawer.open();
  };

  const api: ClickBladesApi = {
    findVehicles,
    listMakes,
    listModels,
    listYears,
    buildCartAdd,
    loadIndex: () => loadIndex(),
    addToCart: async (vehicle, includeRear) => {
      const index = await loadIndex();
      const result = buildCartAdd(index, vehicle, { includeRear });
      await postCartAdd(result.payload);
      drawer.refresh();
      drawer.open();
      return result;
    },
  };
  window.ClickBlades = api;

  const start = (): void => {
    if (!needsIndex()) {
      return;
    }
    loadIndex()
      .then((index) => {
        mountHeaderSearch(index);
        mountMakes(index);
        mountFinder(index, {
          addKit,
          onError: (message) => drawer.fail(message),
        });
        mountProductPage(index, {
          openCart: drawer.open,
          refreshCart: drawer.refresh,
          blade3d,
        });
      })
      .catch(() => {
        const message =
          'We could not load the vehicle list. Refresh the page, or call us and we will find your blades.';
        showFinderStatus(message);
        drawer.fail(message);
      });
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
}

boot();
