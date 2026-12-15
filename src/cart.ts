/**
 * Cart payload builder.
 *
 * A customer picks a vehicle and a kit. This module turns that choice into the
 * exact POST /cart/add.js body, and refuses to build a body it cannot trust.
 * An unbound Shopify variant id is a hard failure: silently adding a made-up id
 * would put the wrong blade in someone's cart.
 */

import { adaptorKeyFor } from './fitment.ts';
import { KIT_LABELS, kitFor } from './kit.ts';
import type { KitKey, KitView } from './kit.ts';
import type {
  Adaptor,
  BladePosition,
  BladeSku,
  CartAddResult,
  CartErrorCode,
  CartLine,
  CartNote,
  CartOptions,
  FitmentIndex,
  KitLineProperties,
  ShopifyVariantId,
  VehicleFitment,
} from './types.ts';
import { isShopifyVariantId } from './types.ts';

/** The adaptor code used when our data does not pin the arm yet. */
export const STAFF_CHECK_ADAPTOR_CODE = 'tbc';

/** A cart build failure with a machine readable code. */
export class CartError extends Error {
  readonly code: CartErrorCode;
  readonly detail: string;
  /** The HTTP status when a cart POST was rejected, otherwise null. */
  readonly status: number | null;

  constructor(code: CartErrorCode, detail: string, status: number | null = null) {
    super(`${code}: ${detail}`);
    this.name = 'CartError';
    this.code = code;
    this.detail = detail;
    this.status = status;
  }
}

/** Re-exported so cart callers import one module. The guard lives with the brand. */
export { isShopifyVariantId };

/** Widen a raw index value into a variant id, refusing anything unbound. */
export function toVariantId(raw: number | null, sku: string): ShopifyVariantId {
  if (!isShopifyVariantId(raw)) {
    throw new CartError(
      'unbound-variant',
      `SKU ${sku} has no Shopify variant id; import the product and fill shopify_variant_id in data/clickblades-skus.csv`,
    );
  }
  return raw;
}

function readBlade(index: FitmentIndex, sku: string): BladeSku {
  const blade = index.skuCatalog[sku];
  if (blade === undefined) {
    throw new CartError('unknown-sku', `SKU ${sku} is not in the blade catalogue`);
  }
  return blade;
}

function readAdaptor(index: FitmentIndex, code: string, position: BladePosition): Adaptor {
  const expected = position === 'Rear' ? 'rear' : 'front';
  const adaptor = index.adaptors[adaptorKeyFor(expected, code)];
  if (adaptor === undefined) {
    throw new CartError('unknown-adaptor', `adaptor code ${code} is not in the adaptor table`);
  }
  if (adaptor.position !== expected) {
    throw new CartError(
      'unknown-adaptor',
      `adaptor ${code} is a ${adaptor.position} adaptor but was used at ${position}`,
    );
  }
  return adaptor;
}

interface BuiltLine {
  readonly line: CartLine;
  readonly priceAud: number;
}

function buildLine(
  index: FitmentIndex,
  vehicle: VehicleFitment,
  blade: { readonly sku: string },
  position: BladePosition,
  adaptorCode: string,
): BuiltLine {
  const priced = readBlade(index, blade.sku);
  const adaptor = readAdaptor(index, adaptorCode, position);
  const line: CartLine = {
    id: toVariantId(priced.variantId, blade.sku),
    quantity: 1,
    properties: {
      'Fits Vehicle': vehicle.label,
      Position: position,
      Adaptor: adaptor.label,
    },
  };
  return { line, priceAud: priced.priceAud };
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function staffCheckNote(position: BladePosition): CartNote {
  return position === 'Rear'
    ? {
        code: 'staff-check-rear-adaptor',
        message: 'Our team confirms your rear adaptor before the order ships.',
      }
    : {
        code: 'staff-check-front-adaptor',
        message: 'Our team confirms your front adaptor before the order ships.',
      };
}

/**
 * Build the /cart/add.js body for one vehicle.
 *
 * Front lines are always one line per blade, so an equal-size pair stays two
 * distinct lines instead of collapsing into a quantity of two. A vehicle with a
 * single front wiper produces one front line. A missing rear fitment is a note,
 * not a failure, because most utes and vans simply have no rear blade.
 */
export function buildCartAdd(
  index: FitmentIndex,
  vehicle: VehicleFitment,
  options: CartOptions,
): CartAddResult {
  const { front } = vehicle;
  if (front.driver.sku === '') {
    throw new CartError('no-front-fitment', `vehicle ${vehicle.id} has no front blade`);
  }

  const lines: CartLine[] = [];
  const notes: CartNote[] = [];
  let subtotalAud = 0;

  const addFront = (blade: { readonly sku: string }, position: BladePosition): void => {
    const built = buildLine(index, vehicle, blade, position, front.adaptorCode);
    lines.push(built.line);
    subtotalAud += built.priceAud;
    if (readAdaptor(index, front.adaptorCode, position).needsStaffCheck) {
      const note = staffCheckNote(position);
      if (!notes.some((existing) => existing.code === note.code)) {
        notes.push(note);
      }
    }
  };

  addFront(front.driver, 'Driver');
  switch (front.kind) {
    case 'pair':
      addFront(front.passenger, 'Passenger');
      break;
    case 'single':
      break;
    default: {
      const exhaustive: never = front;
      throw new CartError('no-front-fitment', `unhandled front layout ${JSON.stringify(exhaustive)}`);
    }
  }

  if (options.includeRear) {
    if (vehicle.rear === null) {
      notes.push({
        code: 'rear-not-mapped',
        message:
          'This vehicle has no rear blade in our catalogue yet. The front kit ships on its own.',
      });
    } else {
      const built = buildLine(
        index,
        vehicle,
        { sku: vehicle.rear.bladeSku },
        'Rear',
        vehicle.rear.adaptorCode,
      );
      lines.push(built.line);
      subtotalAud += built.priceAud;
      if (readAdaptor(index, vehicle.rear.adaptorCode, 'Rear').needsStaffCheck) {
        notes.push(staffCheckNote('Rear'));
      }
    }
  }

  return {
    payload: { items: lines },
    notes,
    subtotalAud: roundMoney(subtotalAud),
  };
}

/**
 * Build the cart body for a car kit product.
 *
 * A car product page knows its own Shopify variant, so the kit is one line on
 * that variant and the exact blade SKUs ride along as line item properties. The
 * warehouse reads the SKUs off the order; the customer sees one kit. This is the
 * path that works before the 174 blade variant ids are bound, and the multi-SKU
 * path takes over the moment they are.
 */
export function buildKitProductAdd(view: KitView, variantId: number, kitKey: KitKey): CartAddResult {
  if (!isShopifyVariantId(variantId)) {
    throw new CartError('unbound-variant', 'the car kit product has no usable variant id');
  }
  const kit = kitFor(view, kitKey);
  const frontLines = view.lines.filter((entry) => entry.role === 'front');
  const rearLine = view.lines.find((entry) => entry.role === 'rear');

  const driver = frontLines[0];
  const passenger = frontLines[1];
  const adaptor = view.frontAdaptor?.label ?? 'Needs staff check';

  const properties: KitLineProperties = {
    'Fits Vehicle': view.vehicle.label,
    Kit: KIT_LABELS[kitKey],
    'Driver SKU': driver?.sku ?? '',
    Adaptor: adaptor,
    ...(passenger === undefined ? {} : { 'Passenger SKU': passenger.sku }),
    ...(rearLine === undefined || kit.key === 'front' ? {} : { 'Rear SKU': rearLine.sku }),
  };

  const notes: CartNote[] = [];
  if (view.staffCheck) {
    notes.push(staffCheckNote('Driver'));
  }
  if (view.kits.every((entry) => entry.lineCount === 0)) {
    throw new CartError('no-front-fitment', `vehicle ${view.vehicle.id} has no blade to sell`);
  }

  return {
    payload: { items: [{ id: variantId, quantity: 1, properties }] },
    notes,
    subtotalAud: kit.aud,
  };
}

/** Build a single line for the rear blade alone, for a car that has one. */
export function buildRearAdd(index: FitmentIndex, vehicle: VehicleFitment): CartAddResult {
  if (vehicle.rear === null) {
    throw new CartError('no-front-fitment', `vehicle ${vehicle.id} has no rear blade`);
  }
  const built = buildLine(index, vehicle, { sku: vehicle.rear.bladeSku }, 'Rear', vehicle.rear.adaptorCode);
  const notes: CartNote[] = [];
  if (readAdaptor(index, vehicle.rear.adaptorCode, 'Rear').needsStaffCheck) {
    notes.push(staffCheckNote('Rear'));
  }
  return {
    payload: { items: [built.line] },
    notes,
    subtotalAud: roundMoney(built.priceAud),
  };
}
