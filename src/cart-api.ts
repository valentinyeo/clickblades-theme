/**
 * Storefront network calls.
 *
 * Two boundaries live here: the shipped fitment index is parsed before anyone
 * reads it, and every cart write goes through one function so a rejection is a
 * typed error the caller can show, never a silent failure. The index URL is
 * never invented here; Liquid publishes it through the layout meta tag.
 */

import { CartError } from './cart.ts';
import { decodeIndex } from './codec.ts';
import type { CartAddPayload, FitmentIndex } from './types.ts';

/** Where Shopify accepts cart additions. */
export const CART_ADD_URL = '/cart/add.js';

/** The meta tag the theme layout fills with Shopify's own asset URL. */
export const INDEX_URL_META = 'meta[name="cb-fitment-index-url"]';

/** A finder or product root may publish the URL instead of the layout. */
export const INDEX_URL_ATTR = '[data-cb-index-url]';

let indexPromise: Promise<FitmentIndex> | null = null;

/**
 * Read the fitment index URL the theme published.
 *
 * Only Liquid can build a correct asset URL, because `asset_url` carries the
 * CDN host and the theme version. Guessing a bare /assets/ path returns a 404
 * on a live store, so this reader is the only way in and an absent URL is a
 * hard failure rather than a silent fallback.
 */
export function readIndexUrl(root: ParentNode = document): string | null {
  const meta = root.querySelector(INDEX_URL_META);
  const fromMeta = meta instanceof HTMLMetaElement ? meta.content.trim() : '';
  if (fromMeta !== '') {
    return fromMeta;
  }
  const host = root.querySelector(INDEX_URL_ATTR);
  const fromAttr = host instanceof HTMLElement ? (host.dataset['cbIndexUrl'] ?? '').trim() : '';
  if (fromAttr !== '') {
    return fromAttr;
  }
  return null;
}

/** Load and parse the fitment index once per page view. */
export function loadFitmentIndex(url: string): Promise<FitmentIndex> {
  if (indexPromise !== null) {
    return indexPromise;
  }
  if (url.trim() === '') {
    return Promise.reject(new Error('the theme layout published no fitment index URL'));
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
      response.status,
    );
  }
}
