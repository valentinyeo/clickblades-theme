/**
 * The live car page link.
 *
 * Every car page is a real URL on the store: `/search?car=<fitment id>` is
 * rendered by the search template and hydrated from the fitment index, so the
 * page works before any car product has been imported. Imported kit products
 * keep their own `/products/<handle>` URL, and both views render the same
 * section.
 */

import type { VehicleFitment } from './types.ts';

/** The shareable product page URL for one fitment. */
export function previewPageHref(vehicle: Pick<VehicleFitment, 'id'>): string {
  return `/search?car=${encodeURIComponent(vehicle.id)}`;
}
