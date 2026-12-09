/**
 * Storefront tests.
 *
 * Four things here are customer-facing and easy to break: the shipped index
 * file (its size, its round trip and its refusal of a bad row), the kit the
 * finder and the car page quote, the one-line kit fallback that keeps Add to
 * Cart working before the blade variants are bound, and the stock the generated
 * product CSVs import with.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { compileCatalog, EXPECTED, INVENTORY_QTY, MAX_INDEX_BYTES, parseCsv } from '../scripts/build-catalog.mjs';
import { buildCartAdd, buildKitProductAdd, buildRearAdd, CartError } from '../src/cart.ts';
import { decodeIndex, encodeIndex, ROW_WIDTH } from '../src/codec.ts';
import { FitmentIndexError, kitHandle } from '../src/fitment.ts';
import { buildKitView, KIT_LABELS, kitCall, kitFor } from '../src/kit.ts';

const REAL = compileCatalog();
const SHIPPED = JSON.parse(REAL.indexJson);
const INDEX = decodeIndex(SHIPPED);

/** Bind every SKU to a numeric variant id so the multi-SKU path can be walked. */
function bindVariants(index) {
  const skuCatalog = {};
  let next = 900000;
  for (const [sku, entry] of Object.entries(index.skuCatalog)) {
    next += 1;
    skuCatalog[sku] = { ...entry, variantId: next };
  }
  return { ...index, skuCatalog };
}

function priceOf(index, sku) {
  return index.skuCatalog[sku].priceAud;
}

/** Money is compared at cent precision, the same rounding the kit view uses. */
function aud(value) {
  return Math.round(value * 100) / 100;
}

// ---------------------------------------------------------------------------
// The shipped index file
// ---------------------------------------------------------------------------

test('the shipped index decodes to exactly the model the compiler built', () => {
  assert.deepEqual(INDEX, REAL.index);
  assert.equal(INDEX.vehicles.length, EXPECTED.vehicles);
  assert.equal(Object.keys(INDEX.adaptors).length, EXPECTED.adaptors);
});

test('the shipped index stays inside its byte budget and stores no derived id', () => {
  const bytes = Buffer.byteLength(REAL.indexJson, 'utf8');
  assert.ok(bytes < MAX_INDEX_BYTES, `index is ${String(bytes)} bytes, budget is ${String(MAX_INDEX_BYTES)}`);
  assert.equal(SHIPPED.vehicles.every((row) => row.length === ROW_WIDTH), true);
  assert.equal(REAL.indexJson.includes('"id"'), false);
});

test('encoding the decoded index reproduces the shipped file byte for byte', () => {
  assert.equal(encodeIndex(INDEX), REAL.indexJson);
});

test('a truncated vehicle row is refused instead of shipping half a car', () => {
  const broken = { ...SHIPPED, vehicles: [[...SHIPPED.vehicles[0]].slice(0, 12)] };
  assert.throws(() => decodeIndex(broken), (error) => error instanceof FitmentIndexError);
});

test('a dangling dictionary reference is refused', () => {
  const row = [...SHIPPED.vehicles[0]];
  row[0] = 9999;
  assert.throws(
    () => decodeIndex({ ...SHIPPED, vehicles: [row] }),
    (error) => error instanceof FitmentIndexError && error.problems.some((line) => line.includes('make')),
  );
});

// ---------------------------------------------------------------------------
// Kit the customer is quoted
// ---------------------------------------------------------------------------

const FULL_KIT_CAR = INDEX.vehicles.find(
  (vehicle) => vehicle.make === 'Toyota' && vehicle.model === 'RAV4' && vehicle.rear !== null,
);

test('the kit quote matches the blades and prices in the catalogue', () => {
  assert.ok(FULL_KIT_CAR !== undefined, 'expected a RAV4 with a rear blade');
  const view = buildKitView(INDEX, FULL_KIT_CAR);
  const positions = view.lines.map((line) => line.position);
  assert.deepEqual(positions, ['Driver', 'Passenger', 'Rear']);

  for (const line of view.lines) {
    const blade = INDEX.skuCatalog[line.sku];
    assert.equal(line.sizeIn, blade.sizeIn);
    assert.equal(line.priceAud, blade.priceAud);
    assert.ok(line.mm > 0, `${line.position} has no millimetre length`);
  }

  const frontOnly = view.kits[0];
  const frontAndRear = view.kits.find((kit) => kit.key === 'front-rear');
  const rearOnly = view.kits.find((kit) => kit.key === 'rear');
  assert.equal(frontOnly.key, 'front');
  assert.equal(frontOnly.aud, aud(priceOf(INDEX, FULL_KIT_CAR.front.driver.sku) + priceOf(INDEX, FULL_KIT_CAR.front.passenger.sku)));
  assert.equal(frontAndRear.aud, aud(view.lines.reduce((total, line) => total + line.priceAud, 0)));
  assert.equal(rearOnly.aud, priceOf(INDEX, FULL_KIT_CAR.rear.bladeSku));
  assert.deepEqual(rearOnly.skus, [FULL_KIT_CAR.rear.bladeSku]);
  assert.equal(view.staffCheck, false);
});

test('a single wiper vehicle quotes one front blade and no passenger', () => {
  const single = INDEX.vehicles.find((vehicle) => vehicle.front.kind === 'single');
  assert.ok(single !== undefined);
  const view = buildKitView(INDEX, single);
  assert.deepEqual(view.lines.map((line) => line.position), ['Driver']);
  assert.equal(view.kits[0].lineCount, 1);
});

test('a tbc adaptor is surfaced as a staff check, never silently mapped', () => {
  const tbc = INDEX.vehicles.find((vehicle) => vehicle.front.adaptorCode === 'tbc');
  assert.ok(tbc !== undefined);
  const view = buildKitView(INDEX, tbc);
  assert.equal(view.staffCheck, true);
  assert.equal(view.lines[0].adaptorLabel, 'Needs staff check');
});

test('a kit key that the car does not have falls back to the front kit', () => {
  const frontOnlyCar = INDEX.vehicles.find((vehicle) => vehicle.rear === null);
  assert.ok(frontOnlyCar !== undefined);
  const view = buildKitView(INDEX, frontOnlyCar);
  assert.equal(kitFor(view, 'rear').key, 'front');
});

test('the car handle matches the product name the importer writes', () => {
  const handle = kitHandle({
    make: 'Toyota',
    model: 'Hilux',
    series: 'AN120',
    body: 'Ute',
    yearFrom: 2015,
    yearTo: 2025,
  });
  assert.equal(handle, 'toyota-hilux-2015-2025-an120-wiper-blades');
});

// ---------------------------------------------------------------------------
// No dead product links
// ---------------------------------------------------------------------------

/** The unique product handles the Shopify import writes, in file order. */
function importedHandles(csv) {
  const rows = parseCsv(csv);
  const at = rows[0].indexOf('Handle');
  return [...new Set(rows.slice(1).map((row) => row[at]).filter((handle) => handle !== ''))];
}

test('the index names exactly the vehicles that have a kit product page', () => {
  assert.deepEqual(INDEX.kitProductHandles, importedHandles(REAL.top50Csv));
  assert.equal(INDEX.kitProductHandles.length, EXPECTED.topCars);
  assert.equal(new Set(INDEX.kitProductHandles).size, INDEX.kitProductHandles.length);
  const resolved = new Set(
    INDEX.vehicles
      .filter((vehicle) => INDEX.kitProductHandles.includes(kitHandle(vehicle)))
      .map((vehicle) => kitHandle(vehicle)),
  );
  assert.equal(resolved.size, EXPECTED.topCars, 'a kit handle names no vehicle in the index');
});

test('an unbound car with a kit page links to it, and one without never links a 404', () => {
  const withPage = INDEX.vehicles.find((vehicle) => INDEX.kitProductHandles.includes(kitHandle(vehicle)));
  const withoutPage = INDEX.vehicles.find((vehicle) => !INDEX.kitProductHandles.includes(kitHandle(vehicle)));
  assert.ok(withPage !== undefined, 'expected a vehicle with a kit product page');
  assert.ok(withoutPage !== undefined, 'expected a vehicle without a kit product page');

  const pageView = buildKitView(INDEX, withPage);
  assert.equal(pageView.bound, false);
  const pageCall = kitCall(INDEX, pageView);
  assert.equal(pageCall.kind, 'kit-page');
  assert.equal(pageCall.href, `/products/${kitHandle(withPage)}`);

  const bareView = buildKitView(INDEX, withoutPage);
  assert.equal(bareView.bound, false);
  // The blade sizes, SKUs and adaptor are still shown in full for this car.
  assert.ok(bareView.lines.length > 0);
  assert.ok(bareView.lines.every((line) => line.sku !== '' && line.sizeIn > 0));

  const bareCall = kitCall(INDEX, bareView);
  assert.equal(bareCall.kind, 'request');
  assert.equal(bareCall.href.includes('/products/'), false);
  assert.equal(bareCall.href, `/pages/contact?vehicle=${encodeURIComponent(withoutPage.label)}`);
  assert.ok(bareCall.notice.includes('Exact sizes confirmed'));
});

test('a car whose blades are bound gets no extra action at all', () => {
  const bound = bindVariants(INDEX);
  assert.equal(kitCall(bound, buildKitView(bound, FULL_KIT_CAR)), null);
});

// ---------------------------------------------------------------------------
// Cart paths
// ---------------------------------------------------------------------------

test('bound blade variants add one line per physical blade', () => {
  const bound = bindVariants(INDEX);
  const view = buildKitView(bound, FULL_KIT_CAR);
  assert.equal(view.bound, true);
  const result = buildCartAdd(bound, FULL_KIT_CAR, { includeRear: true });
  assert.equal(result.payload.items.length, 3);
  assert.deepEqual(
    result.payload.items.map((item) => item.properties.Position),
    ['Driver', 'Passenger', 'Rear'],
  );
  assert.equal(result.payload.items[0].properties['Fits Vehicle'], FULL_KIT_CAR.label);
});

test('the rear only kit adds the single rear blade', () => {
  const bound = bindVariants(INDEX);
  const result = buildRearAdd(bound, FULL_KIT_CAR);
  assert.equal(result.payload.items.length, 1);
  assert.equal(result.payload.items[0].properties.Position, 'Rear');
  assert.equal(result.payload.items[0].properties.Adaptor, buildKitView(bound, FULL_KIT_CAR).rearAdaptor.label);
  assert.equal(result.subtotalAud, priceOf(INDEX, FULL_KIT_CAR.rear.bladeSku));
});

test('the kit product fallback carries every SKU on the line properties', () => {
  const view = buildKitView(INDEX, FULL_KIT_CAR);
  assert.equal(view.bound, false);
  const result = buildKitProductAdd(view, 5551234, 'front-rear');
  assert.equal(result.payload.items.length, 1);
  const line = result.payload.items[0];
  assert.equal(line.id, 5551234);
  assert.equal(line.quantity, 1);
  assert.equal(line.properties['Fits Vehicle'], FULL_KIT_CAR.label);
  assert.equal(line.properties.Kit, KIT_LABELS['front-rear']);
  assert.equal(line.properties['Driver SKU'], FULL_KIT_CAR.front.driver.sku);
  assert.equal(line.properties['Passenger SKU'], FULL_KIT_CAR.front.passenger.sku);
  assert.equal(line.properties['Rear SKU'], FULL_KIT_CAR.rear.bladeSku);
  assert.equal(result.subtotalAud, view.kits.find((kit) => kit.key === 'front-rear').aud);
});

test('the kit product fallback leaves the rear SKU off a front only kit', () => {
  const view = buildKitView(INDEX, FULL_KIT_CAR);
  const properties = buildKitProductAdd(view, 5551234, 'front').payload.items[0].properties;
  assert.equal(properties['Rear SKU'], undefined);
  assert.equal(properties.Kit, KIT_LABELS.front);
});

test('a kit product with no usable variant id is refused', () => {
  const view = buildKitView(INDEX, FULL_KIT_CAR);
  assert.throws(
    () => buildKitProductAdd(view, 0, 'front'),
    (error) => error instanceof CartError && error.code === 'unbound-variant',
  );
});

// ---------------------------------------------------------------------------
// Generated product CSVs are stocked
// ---------------------------------------------------------------------------

function inventoryColumn(text) {
  const rows = parseCsv(text);
  const header = rows[0];
  const at = header.indexOf('Variant Inventory Qty');
  return rows.slice(1).map((row) => row[at]);
}

test('every generated product row imports with stock on hand', () => {
  assert.equal(INVENTORY_QTY, 100);
  for (const [label, csv] of [
    ['skus', REAL.skusCsv],
    ['top cars', REAL.top50Csv],
  ]) {
    const quantities = inventoryColumn(csv);
    assert.ok(quantities.length > 0, `${label} csv has no product rows`);
    assert.equal(
      quantities.every((value) => value === String(INVENTORY_QTY)),
      true,
      `${label} csv ships a row without ${String(INVENTORY_QTY)} units`,
    );
  }
});
