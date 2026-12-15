/**
 * Out-of-stock rules.
 *
 * Matt can mark a vehicle or a blade size out of stock from Shopify Admin theme
 * settings, or let Shopify's own product availability and `out-of-stock` tag do
 * it. The theme publishes the manual rules as meta tags in layout/theme.liquid;
 * this module parses them at the boundary and decides whether one kit can be
 * added to the cart. Everything here is pure over plain data so the rules can
 * be proven in Node without a storefront.
 */

/** What the theme layout publishes as the out-of-stock meta tags. */
export interface StockConfigInput {
  readonly cars?: string | null;
  readonly skus?: string | null;
  readonly note?: string | null;
}

/** Parsed manual out-of-stock rules and the message a shopper sees. */
export interface StockConfig {
  readonly cars: readonly string[];
  readonly skus: readonly string[];
  readonly note: string;
}

/** The vehicle fields a stock rule needs. A full VehicleFitment satisfies this. */
export interface VehicleStockIdentity {
  readonly id: string;
  readonly label: string;
  readonly make: string;
  readonly model: string;
}

/** One blade line in the selected kit. A KitLine satisfies this. */
export interface StockLine {
  readonly role: 'front' | 'rear';
  readonly sizeIn: number;
  readonly sku: string;
}

/** One Shopify variant as the product section embeds it. */
export interface ShopifyStockVariant {
  readonly id: number;
  readonly title: string;
  readonly available?: boolean | null;
}

/**
 * Shopify's own availability for the product page.
 *
 * `available` is null on a live car page that has no imported product yet, so
 * null must never be read as "out of stock". `selectedVariantId` names the
 * variant behind the kit currently chosen in the chooser.
 */
export interface ShopifyStockPayload {
  readonly available?: boolean | null;
  readonly tags?: readonly string[];
  readonly variants?: readonly ShopifyStockVariant[];
  readonly selectedVariantId?: number | undefined;
}

/** Why the selected kit cannot be bought right now. */
export type StockReason = 'manual-car' | 'shopify-unavailable' | 'manual-sku';

/** The outcome of checking one kit against every stock rule. */
export type KitStockResult =
  | { readonly available: true }
  | { readonly available: false; readonly reason: StockReason; readonly message: string };

/** Shown when Matt leaves the custom out-of-stock note blank. */
export const DEFAULT_OUT_OF_STOCK_MESSAGE =
  'Temporarily out of stock for this vehicle. Leave your details and our Australian team will let you know as soon as it is back.';

const SIZE_RULE = /^(front|rear)\s*:\s*(\d+(?:\.\d+)?)$/i;

/** Split one textarea setting into trimmed entries, dropping comments and blanks. */
export function parseStockEntries(raw: string | null | undefined): readonly string[] {
  const entries: string[] = [];
  for (const line of (raw ?? '').split(/\r\n|\r|\n|\|/)) {
    const trimmedLine = line.trim();
    if (trimmedLine === '' || trimmedLine.startsWith('#')) {
      continue;
    }
    for (const part of trimmedLine.split(',')) {
      const entry = part.trim();
      if (entry === '' || entry.startsWith('#')) {
        continue;
      }
      entries.push(entry);
    }
  }
  return entries;
}

/** Parse the three raw setting strings into the typed stock config. */
export function parseStockConfig(raw: StockConfigInput = {}): StockConfig {
  return {
    cars: parseStockEntries(raw.cars),
    skus: parseStockEntries(raw.skus),
    note: (raw.note ?? '').trim(),
  };
}

function metaContent(root: ParentNode, name: string): string {
  const meta = root.querySelector(`meta[name="${name}"]`);
  if (meta === null) {
    return '';
  }
  return meta.getAttribute('content') ?? '';
}

/** Read the stock config the layout published as meta tags. */
export function readStockConfig(root: ParentNode = document): StockConfig {
  return parseStockConfig({
    cars: metaContent(root, 'cb-oos-cars'),
    skus: metaContent(root, 'cb-oos-skus'),
    note: metaContent(root, 'cb-oos-note'),
  });
}

/** The message shown for any out-of-stock kit. */
export function outOfStockMessage(config: StockConfig): string {
  const note = config.note.trim();
  return note === '' ? DEFAULT_OUT_OF_STOCK_MESSAGE : note;
}

/** Lowercase words with punctuation and accents folded away. */
function tokensOf(value: string): readonly string[] {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter((token) => token !== '');
}

/**
 * True when every rule token appears as a whole word in the target, in order.
 * Whole words keep `Mazda 3` on the Mazda 3 and off the Mazda 323.
 */
function containsTokens(target: readonly string[], rule: readonly string[]): boolean {
  if (rule.length === 0 || rule.length > target.length) {
    return false;
  }
  for (let start = 0; start <= target.length - rule.length; start += 1) {
    let matched = true;
    for (let offset = 0; offset < rule.length; offset += 1) {
      if (target[start + offset] !== rule[offset]) {
        matched = false;
        break;
      }
    }
    if (matched) {
      return true;
    }
  }
  return false;
}

/** True when a manual car rule names this vehicle. */
export function isVehicleOutOfStock(
  vehicle: VehicleStockIdentity,
  config: StockConfig,
): boolean {
  const id = vehicle.id.trim().toLowerCase();
  const labelTokens = tokensOf(vehicle.label);
  const identityTokens = tokensOf(`${vehicle.make} ${vehicle.model}`);
  for (const rule of config.cars) {
    if (rule.trim().toLowerCase() === id) {
      return true;
    }
    const ruleTokens = tokensOf(rule);
    if (containsTokens(labelTokens, ruleTokens) || containsTokens(identityTokens, ruleTokens)) {
      return true;
    }
  }
  return false;
}

function shopifyUnavailable(payload: ShopifyStockPayload | null | undefined): boolean {
  if (payload === null || payload === undefined) {
    return false;
  }
  if (payload.available === false) {
    return true;
  }
  if ((payload.tags ?? []).some((tag) => tag.trim().toLowerCase().includes('out-of-stock'))) {
    return true;
  }
  const selectedId = payload.selectedVariantId;
  if (selectedId !== undefined && selectedId > 0) {
    const selected = (payload.variants ?? []).find((variant) => variant.id === selectedId);
    if (selected?.available === false) {
      return true;
    }
  }
  return false;
}

function hasManualSkuRule(lines: readonly StockLine[], entries: readonly string[]): boolean {
  for (const entry of entries) {
    const lowered = entry.trim().toLowerCase();
    const sizeRule = SIZE_RULE.exec(entry.trim());
    const wantedRole = sizeRule?.[1]?.toLowerCase();
    const wantedSize = sizeRule === null ? Number.NaN : Number(sizeRule[2]);
    for (const line of lines) {
      if (line.sku.trim().toLowerCase() === lowered) {
        return true;
      }
      if (
        (wantedRole === 'front' || wantedRole === 'rear') &&
        Number.isFinite(wantedSize) &&
        line.role === wantedRole &&
        line.sizeIn === wantedSize
      ) {
        return true;
      }
    }
  }
  return false;
}

/** Check one selected kit against manual, Shopify and SKU stock rules, in that order. */
export function checkKitStock(
  vehicle: VehicleStockIdentity,
  kitLines: readonly StockLine[],
  config: StockConfig,
  shopifyPayload: ShopifyStockPayload | null = null,
): KitStockResult {
  const message = outOfStockMessage(config);
  if (isVehicleOutOfStock(vehicle, config)) {
    return { available: false, reason: 'manual-car', message };
  }
  if (shopifyUnavailable(shopifyPayload)) {
    return { available: false, reason: 'shopify-unavailable', message };
  }
  if (hasManualSkuRule(kitLines, config.skus)) {
    return { available: false, reason: 'manual-sku', message };
  }
  return { available: true };
}
