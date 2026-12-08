/**
 * Browser entry point for the Click Blades storefront.
 *
 * esbuild bundles this file into assets/cb-app.js. No other JavaScript runs on
 * the storefront: the theme linter fails any Liquid file that carries a raw
 * script tag. Each surface mounts only when its markup is on the page, so one
 * bundle serves the homepage, the car kit page and the supporting templates.
 */

import { buildCartAdd } from './cart.ts';
import { loadFitmentIndex, postCartAdd } from './cart-api.ts';
import { createCartDrawer } from './cart-drawer.ts';
import { mountFinder } from './finder.ts';
import { findVehicles, listMakes, listModels, listYears } from './fitment.ts';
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
  return document.querySelector('[data-cb-finder],[data-cb-makes],[data-cb-product]') !== null;
}

/** Register the global API and mount every surface this page carries. */
export function boot(): void {
  if (typeof document === 'undefined') {
    return;
  }
  const drawer = createCartDrawer();

  const addKit = async (vehicle: VehicleFitment, includeRear: boolean): Promise<void> => {
    const index = await loadFitmentIndex();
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
    loadIndex: () => loadFitmentIndex(),
    addToCart: async (vehicle, includeRear) => {
      const index = await loadFitmentIndex();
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
    loadFitmentIndex()
      .then((index) => {
        mountMakes(index);
        mountFinder(index, {
          addKit,
          onError: (message) => drawer.fail(message),
        });
        mountProductPage(index, {
          openCart: drawer.open,
          refreshCart: drawer.refresh,
        });
      })
      .catch(() => {
        drawer.fail('We could not load the vehicle list. Refresh the page or call us and we will help.');
      });
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
}

boot();
