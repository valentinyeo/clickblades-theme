/**
 * Storefront network calls.
 *
 * Two boundaries live here: the shipped fitment index is parsed before anyone
 * reads it, and every cart write goes through one function so a rejection is a
 * typed error the caller can show, never a silent failure.
 */

import { CartError } from './cart.ts';
import { decodeIndex } from './codec.ts';
import type { CartAddPayload, FitmentIndex } from './types.ts';

/** Where the compiled index lives. */
export const FITMENT_INDEX_URL = '/assets/cb-fitment-index.json';

/** Where Shopify accepts cart additions. */
export const CART_ADD_URL = '/cart/add.js';

let indexPromise: Promise<FitmentIndex> | null = null;

/** Load and parse the fitment index once per page view. */
export function loadFitmentIndex(url: string = FITMENT_INDEX_URL): Promise<FitmentIndex> {
  if (indexPromise !== null) {
    return indexPromise;
  }
  indexPromise = fetch(url, { headers: { Accept: 'application/json' } })
    .then((response) => {
      if (!response.ok) {
        throw new Error(`fitment index request failed with ${String(response.status)}`);
      }
      return response.json() as Promise<unknown>;
    })
    .then((raw) => decodeIndex(raw))
    .catch((error: unknown) => {
      indexPromise = null;
      throw error instanceof Error ? error : new Error('fitment index could not be read');
    });
  return indexPromise;
}

/** POST one cart body and refuse to pretend it worked. */
export async function postCartAdd(payload: CartAddPayload): Promise<void> {
  const response = await fetch(CART_ADD_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new CartError(
      'cart-rejected',
      `cart add rejected with ${String(response.status)}; the variant may not be imported yet`,
    );
  }
}
