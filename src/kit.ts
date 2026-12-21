/**
 * Kit presentation model.
 *
 * One vehicle in the index becomes one kit: the exact blades that leave the
 * warehouse, what each costs, which adaptor goes on, and the three kits a
 * customer can buy. The finder, the car page and the pick slip all read this,
 * so the screen can never disagree with the cart payload.
 */

import { adaptorKeyFor, kitHandle } from './fitment.ts';
import type { Adaptor, BladeRole, FitmentIndex, VehicleFitment } from './types.ts';

/** Where a blade sits on the car, as the customer reads it. */
export type KitPosition = 'Driver' | 'Passenger' | 'Rear';

/** One physical blade in a kit. */
export interface KitLine {
  readonly position: KitPosition;
  readonly role: BladeRole;
  readonly sizeIn: number;
  readonly mm: number;
  readonly sku: string;
  readonly priceAud: number;
  readonly adaptorCode: string;
  readonly adaptorLabel: string;
  readonly needsStaffCheck: boolean;
}

/** The kits a car page offers. */
export type KitKey = 'front' | 'front-rear' | 'rear';

/** One buyable kit with its price and the blades it ships. */
export interface KitPrice {
  readonly key: KitKey;
  readonly label: string;
  readonly aud: number;
  readonly skus: readonly string[];
  readonly lineCount: number;
}

/** Everything a screen needs to describe one vehicle. */
export interface KitView {
  readonly vehicle: VehicleFitment;
  readonly lines: readonly KitLine[];
  readonly frontAdaptor: Adaptor | null;
  readonly rearAdaptor: Adaptor | null;
  readonly kits: readonly KitPrice[];
  /** Every blade has a Shopify variant id, so the cart can add exact SKUs. */
  readonly bound: boolean;
  /** A front or rear adaptor still needs our team to confirm it. */
  readonly staffCheck: boolean;
}

/** The kit label shown on a card. */
export const KIT_LABELS: Readonly<Record<KitKey, string>> = {
  front: 'Front Pair',
  'front-rear': 'Front & Rear',
  rear: 'Rear Only',
};

/** The kit label shown on the blade stage pill. */
export const KIT_PILL_LABELS: Readonly<Record<KitKey, string>> = {
  front: 'Front only kit',
  'front-rear': 'Front + rear kit',
  rear: 'Rear only kit',
};

/**
 * The blade family a shopper picks above the kit chooser.
 *
 * `spray` is Matt's spray wiper, a beam blade with the washer jets built into
 * the blade instead of the arm. A front blade resolves to its `<size>-WET`
 * SKU and price when that SKU is in the catalogue, so the page quotes the real
 * Spray Wiper SKU and AUD price. Rare fronts over 28 in keep their standard
 * SKU, and the rear blade is unchanged. Rule 6 still refuses an unbound SKU.
 */
export type BladeStyle = 'standard' | 'spray';

/** How each blade family is named to a customer. */
export const BLADE_STYLE_LABELS: Readonly<Record<BladeStyle, string>> = {
  standard: 'Standard Beam',
  spray: 'Spray Wiper',
};

/** Read a blade style from a URL parameter or a data attribute. */
export function parseBladeStyle(raw: string | null | undefined): BladeStyle {
  return (raw ?? '').trim().toLowerCase() === 'spray' ? 'spray' : 'standard';
}

/** The stage pill: the blade family, then the kit that ships. */
export function kitPillText(key: KitKey, style: BladeStyle): string {
  const label = KIT_PILL_LABELS[key];
  if (style === 'spray') {
    return `${BLADE_STYLE_LABELS.spray} · ${label.toLowerCase()}`;
  }
  return label;
}

/** The blade style line the warehouse pick slip carries. */
export function pickSlipStyleLine(style: BladeStyle): string {
  return `Blade style: ${BLADE_STYLE_LABELS[style]}`;
}

function readAdaptor(index: FitmentIndex, position: BladeRole, code: string): Adaptor | null {
  return index.adaptors[adaptorKeyFor(position, code)] ?? null;
}

function readPrice(index: FitmentIndex, sku: string): number {
  return index.skuCatalog[sku]?.priceAud ?? 0;
}

/** Resolve a front blade to its Spray Wiper SKU when one exists for the size. */
function frontSkuForStyle(
  index: FitmentIndex,
  sku: string,
  sizeIn: number,
  style: BladeStyle,
): string {
  if (style !== 'spray') {
    return sku;
  }
  const wetSku = `${String(sizeIn)}-WET`;
  return Object.hasOwn(index.skuCatalog, wetSku) ? wetSku : sku;
}

function isBound(index: FitmentIndex, sku: string): boolean {
  const variantId = index.skuCatalog[sku]?.variantId;
  return typeof variantId === 'number' && variantId > 0;
}

function sumPrices(values: readonly number[]): number {
  const total = values.reduce((running, value) => running + value, 0);
  return Math.round(total * 100) / 100;
}

/** Turn one vehicle row into the kit a customer sees, in the chosen blade style. */
export function buildKitView(
  index: FitmentIndex,
  vehicle: VehicleFitment,
  style: BladeStyle = 'standard',
): KitView {
  const { front, rear } = vehicle;
  const frontAdaptor = readAdaptor(index, 'front', front.adaptorCode);
  const rearAdaptor = rear === null ? null : readAdaptor(index, 'rear', rear.adaptorCode);

  const line = (
    position: KitPosition,
    role: BladeRole,
    sizeIn: number,
    mm: number,
    sku: string,
    adaptor: Adaptor | null,
  ): KitLine => ({
    position,
    role,
    sizeIn,
    mm,
    sku,
    priceAud: readPrice(index, sku),
    adaptorCode: adaptor?.code ?? '',
    adaptorLabel: adaptor?.label ?? 'Needs staff check',
    needsStaffCheck: adaptor === null || adaptor.needsStaffCheck,
  });

  const lines: KitLine[] = [
    line(
      'Driver',
      'front',
      front.driver.in,
      front.driver.mm,
      frontSkuForStyle(index, front.driver.sku, front.driver.in, style),
      frontAdaptor,
    ),
  ];
  if (front.kind === 'pair') {
    lines.push(
      line(
        'Passenger',
        'front',
        front.passenger.in,
        front.passenger.mm,
        frontSkuForStyle(index, front.passenger.sku, front.passenger.in, style),
        frontAdaptor,
      ),
    );
  }
  if (rear !== null) {
    lines.push(line('Rear', 'rear', rear.rearIn, rear.rearMm, rear.bladeSku, rearAdaptor));
  }

  const frontLines = lines.filter((entry) => entry.role === 'front');
  const rearLines = lines.filter((entry) => entry.role === 'rear');

  const kits: KitPrice[] = [
    {
      key: 'front',
      label: frontLines.length === 1 ? 'Front Blade' : KIT_LABELS.front,
      aud: sumPrices(frontLines.map((entry) => entry.priceAud)),
      skus: frontLines.map((entry) => entry.sku),
      lineCount: frontLines.length,
    },
  ];
  if (rearLines.length > 0) {
    kits.push({
      key: 'front-rear',
      label: KIT_LABELS['front-rear'],
      aud: sumPrices(lines.map((entry) => entry.priceAud)),
      skus: lines.map((entry) => entry.sku),
      lineCount: lines.length,
    });
    kits.push({
      key: 'rear',
      label: KIT_LABELS.rear,
      aud: sumPrices(rearLines.map((entry) => entry.priceAud)),
      skus: rearLines.map((entry) => entry.sku),
      lineCount: rearLines.length,
    });
  }

  return {
    vehicle,
    lines,
    frontAdaptor,
    rearAdaptor,
    kits,
    bound: lines.every((entry) => isBound(index, entry.sku)),
    staffCheck: lines.some((entry) => entry.needsStaffCheck),
  };
}

/** The kit a key refers to, or the front kit when the key has no rear. */
export function kitFor(view: KitView, key: KitKey): KitPrice {
  const wanted = view.kits.find((entry) => entry.key === key);
  const fallback = view.kits[0];
  if (wanted !== undefined) {
    return wanted;
  }
  if (fallback === undefined) {
    return { key: 'front', label: KIT_LABELS.front, aud: 0, skus: [], lineCount: 0 };
  }
  return fallback;
}

/** The one-line size summary used under a car name. */
export function sizeSummary(view: KitView): string {
  return view.lines
    .map((entry) => `${entry.position} ${String(entry.sizeIn)} in`)
    .join(' · ');
}

/**
 * What the shop offers a vehicle whose blade variants are not bound yet.
 *
 * `kit-page` means the store published a kit product for this exact trim.
 * `request` is the honest fallback: no link that could 404 or land on another
 * trim's kit, just the exact sizes already on screen and a way to ask our team
 * for the order.
 */
export type KitCall =
  | { readonly kind: 'kit-page'; readonly label: string; readonly href: string }
  | {
      readonly kind: 'request';
      readonly label: string;
      readonly href: string;
      readonly notice: string;
    };

/** The honest next step for a vehicle the cart cannot take yet. */
export function kitCall(index: FitmentIndex, view: KitView): KitCall | null {
  if (view.bound) {
    return null;
  }
  // The curated trim, not the handle: two trims of one model share a handle,
  // and the kit product on the other end carries only one of their blades.
  if (index.kitProductVehicleIds.includes(view.vehicle.id)) {
    return {
      kind: 'kit-page',
      label: 'Open the kit page',
      href: `/products/${kitHandle(view.vehicle)}`,
    };
  }
  return {
    kind: 'request',
    label: 'Request exact-fit order',
    href: `/pages/contact?vehicle=${encodeURIComponent(view.vehicle.label)}`,
    notice:
      'Need help ordering this exact kit? Send your vehicle details and our Australian team will confirm and dispatch your blades.',
  };
}
