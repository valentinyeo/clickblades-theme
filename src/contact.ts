/**
 * Vehicle-prefilled contact form.
 *
 * "Request exact-fit order" opens the contact page with the car already in the
 * URL. This module moves that car into the form, picks the blade style the
 * shopper was looking at, and unhides the form on `/search?contact=1` so the
 * request always has a page to land on, even before the contact page exists in
 * the Shopify admin.
 */

import { qs, show } from './dom.ts';
import { BLADE_STYLE_LABELS, parseBladeStyle } from './kit.ts';
import type { BladeStyle } from './kit.ts';

/** Why the shopper opened the contact form. */
export type ContactReason = 'exact-fit' | 'out-of-stock';

/** What the URL asks the contact form to prefill. */
export interface ContactPrefill {
  /** True on `/search?contact=1`, where the form starts hidden. */
  readonly requested: boolean;
  /** The vehicle name to put in the Vehicle field, empty when none was passed. */
  readonly vehicle: string;
  /** The blade family the shopper was looking at. */
  readonly style: BladeStyle;
  /** `out-of-stock` prefills a notify-me message; anything else is an exact-fit request. */
  readonly reason: ContactReason;
}

/** The message body the contact form starts with for this request. */
export function contactMessage(prefill: Pick<ContactPrefill, 'vehicle' | 'reason'>): string {
  if (prefill.reason !== 'out-of-stock') {
    return '';
  }
  const vehicle = prefill.vehicle.trim();
  return vehicle === ''
    ? 'Please notify me when these wiper blades are back in stock.'
    : `Please notify me when wiper blades for ${vehicle} are back in stock.`;
}

/**
 * Read the contact prefill from a raw query string.
 *
 * `?contact=1` is what the search-page fallback passes, so a request link works
 * before `/pages/contact` exists. `?vehicle=` and `?style=` ride along from the
 * car page either way.
 */
export function readContactPrefill(search: string): ContactPrefill {
  const params = new URLSearchParams(search);
  const requested = params.get('contact') === '1' || params.get('contact') === 'true';
  const reason = (params.get('reason') ?? '').trim().toLowerCase();
  return {
    requested,
    vehicle: (params.get('vehicle') ?? '').trim(),
    style: parseBladeStyle(params.get('style')),
    reason: reason === 'out-of-stock' ? 'out-of-stock' : 'exact-fit',
  };
}

/** Fill the Vehicle field, the blade style and the hidden host, when present. */
export function mountContact(root: ParentNode = document): void {
  if (typeof document === 'undefined') {
    return;
  }
  const host = qs<HTMLElement>('[data-cb-contact-host]', root);
  if (host === null) {
    return;
  }
  const prefill = readContactPrefill(window.location.search);

  if (prefill.requested) {
    show(host, true);
    show(qs<HTMLElement>('[data-cb-search-section]', root), false);
    show(qs<HTMLElement>('[data-cb-car-preview-host]', root), false);
  }

  const vehicle = qs<HTMLInputElement>('[data-cb-contact-vehicle]', root);
  if (vehicle !== null && prefill.vehicle !== '') {
    vehicle.value = prefill.vehicle;
  }
  const style = qs<HTMLSelectElement>('[data-cb-contact-style]', root);
  if (style !== null) {
    style.value = BLADE_STYLE_LABELS[prefill.style];
  }
  const styleNote = qs<HTMLElement>('[data-cb-contact-style-note]', root);
  if (styleNote !== null) {
    styleNote.textContent =
      prefill.style === 'spray'
        ? 'Spray Wiper: our team confirms the integrated washer jet fit for your car before dispatch.'
        : 'Standard beam blades: our team confirms your exact fit before dispatch.';
  }
  const body = qs<HTMLTextAreaElement>('[data-cb-contact-body]', root);
  if (body !== null && prefill.reason === 'out-of-stock') {
    body.value = contactMessage(prefill);
  }
}
