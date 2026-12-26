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

/** Explicit unbound copy of the shipped index, for the rule 6 refusal paths. */
const UNBOUND_INDEX = {
  ...INDEX,
  skuCatalog: Object.fromEntries(
    Object.entries(INDEX.skuCatalog).map(([sku, blade]) => [sku, { ...blade, variantId: null }]),
  ),
};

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
  assert.equal(frontOnly.key, 'front');
  assert.equal(frontOnly.aud, aud(priceOf(INDEX, FULL_KIT_CAR.front.driver.sku) + priceOf(INDEX, FULL_KIT_CAR.front.passenger.sku)));
  assert.equal(frontAndRear.aud, aud(view.lines.reduce((total, line) => total + line.priceAud, 0)));
  assert.deepEqual(view.kits.map((kit) => kit.key), ['front', 'front-rear']);
  assert.equal(view.kits.find((kit) => kit.key === 'rear'), undefined, 'Rear Only is never offered');
  assert.equal(view.staffCheck, false);
});

test('Spray Wiper resolves the real WET SKUs and AUD prices on the same car', () => {
  assert.ok(FULL_KIT_CAR !== undefined, 'expected a RAV4 with a rear blade');
  const view = buildKitView(INDEX, FULL_KIT_CAR, 'spray');
  const frontLines = view.lines.filter((line) => line.role === 'front');
  assert.equal(frontLines.length, 2);
  for (const line of frontLines) {
    assert.equal(line.sku, `${String(line.sizeIn)}-WET`);
    assert.equal(line.priceAud, 49.5);
  }
  const rearLine = view.lines.find((line) => line.role === 'rear');
  assert.ok(rearLine !== undefined);
  assert.equal(rearLine.sku, `${String(rearLine.sizeIn)}-REAR`);
  assert.equal(rearLine.priceAud, 20);

  const frontOnly = view.kits.find((kit) => kit.key === 'front');
  assert.ok(frontOnly !== undefined);
  assert.deepEqual(view.kits.map((kit) => kit.key), ['front']);
  assert.equal(view.kits.find((kit) => kit.key === 'front-rear'), undefined);
  assert.equal(frontOnly.aud, 99);
  assert.deepEqual(frontOnly.skus, frontLines.map((line) => line.sku));
});

test('Spray Wiper keeps a rare over-28 in front on its standard fallback SKU', () => {
  const rare = INDEX.vehicles.find(
    (vehicle) =>
      vehicle.front.driver.in > 28 ||
      (vehicle.front.kind === 'pair' && vehicle.front.passenger.in > 28),
  );
  assert.ok(rare !== undefined, 'expected a vehicle with a front blade over 28 in');
  const view = buildKitView(INDEX, rare, 'spray');
  const oversized = view.lines.filter((line) => line.role === 'front' && line.sizeIn > 28);
  assert.ok(oversized.length > 0);
  for (const line of oversized) {
    assert.equal(line.sku.startsWith('EF-BLADE-'), true);
  }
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

test('no vehicle offers Rear Only in either blade style and Spray Wiper is Front Only', () => {
  for (const vehicle of INDEX.vehicles) {
    const standard = buildKitView(INDEX, vehicle, 'standard');
    const spray = buildKitView(INDEX, vehicle, 'spray');
    const expectedStandard = vehicle.rear === null ? ['front'] : ['front', 'front-rear'];
    assert.deepEqual(
      standard.kits.map((kit) => kit.key),
      expectedStandard,
      `${vehicle.label}: Standard Beam offers the front kit and, with a rear wiper, Front + Rear`,
    );
    assert.deepEqual(
      spray.kits.map((kit) => kit.key),
      ['front'],
      `${vehicle.label}: Spray Wiper offers Front Only`,
    );
    assert.equal(
      standard.kits.some((kit) => kit.key === 'rear') || spray.kits.some((kit) => kit.key === 'rear'),
      false,
      `${vehicle.label}: Rear Only is never offered`,
    );
  }
});

test('the CX-5 and Hilux offer the right kits in Standard Beam and Spray Wiper', () => {
  const cx5 = INDEX.vehicles.find((vehicle) => vehicle.id === 'mazda-cx-5-2017-2026-kf');
  assert.ok(cx5 !== undefined, 'the CX-5 with a rear wiper is missing');
  assert.deepEqual(
    buildKitView(INDEX, cx5, 'standard').kits.map((kit) => kit.key),
    ['front', 'front-rear'],
  );
  const cx5Spray = buildKitView(INDEX, cx5, 'spray');
  assert.deepEqual(cx5Spray.kits.map((kit) => kit.key), ['front']);
  assert.equal(kitFor(cx5Spray, 'front-rear').key, 'front');
  assert.equal(kitFor(cx5Spray, 'rear').key, 'front');

  const hilux = INDEX.vehicles.find(
    (vehicle) =>
      vehicle.make === 'Toyota' &&
      vehicle.model === 'Hilux' &&
      vehicle.yearFrom === 2015 &&
      vehicle.yearTo === 2026,
  );
  assert.ok(hilux !== undefined, 'the Toyota Hilux is missing');
  assert.equal(hilux.rear, null);
  assert.deepEqual(
    buildKitView(INDEX, hilux, 'standard').kits.map((kit) => kit.key),
    ['front'],
  );
  assert.deepEqual(
    buildKitView(INDEX, hilux, 'spray').kits.map((kit) => kit.key),
    ['front'],
  );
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

/**
 * The kit each imported product was built for, keyed by handle.
 * One product has a front and a front-and-rear variant row, so the first row
 * per handle is the whole story.
 */
function importedKits(csv) {
  const rows = parseCsv(csv);
  const header = rows[0];
  const column = (name) => header.indexOf(`${name} [single_line_text_field]`);
  const cols = {
    handle: header.indexOf('Handle'),
    fitmentId: column('Metafield: custom.fitment_id'),
    driverSku: column('Metafield: custom.blade_sku_driver'),
    passengerSku: column('Metafield: custom.blade_sku_passenger'),
    rearSku: column('Metafield: custom.blade_sku_rear'),
    frontAdaptor: column('Metafield: custom.adaptor_code_front'),
    rearAdaptor: column('Metafield: custom.adaptor_code_rear'),
  };
  const kits = new Map();
  for (const row of rows.slice(1)) {
    const handle = row[cols.handle];
    if (handle === '' || kits.has(handle)) {
      continue;
    }
    kits.set(handle, {
      fitmentId: row[cols.fitmentId],
      driverSku: row[cols.driverSku],
      passengerSku: row[cols.passengerSku],
      rearSku: row[cols.rearSku],
      frontAdaptor: row[cols.frontAdaptor],
      rearAdaptor: row[cols.rearAdaptor],
    });
  }
  return kits;
}

/** Every vehicle whose kit action links to a product page. */
function kitPageLinks(index) {
  const links = [];
  for (const vehicle of index.vehicles) {
    const call = kitCall(index, buildKitView(index, vehicle));
    if (call === null || call.kind !== 'kit-page') {
      continue;
    }
    links.push({ vehicle, handle: call.href.slice('/products/'.length) });
  }
  return links;
}

/** One vehicle by its exact display label, or a loud failure. */
function vehicleByLabel(index, label) {
  const found = index.vehicles.find((vehicle) => vehicle.label === label);
  assert.ok(found !== undefined, `the index has no ${label}`);
  return found;
}

test('the index names exactly the vehicles that have a kit product page', () => {
  assert.deepEqual(INDEX.kitProductHandles, importedHandles(REAL.top50Csv));
  assert.equal(INDEX.kitProductHandles.length, EXPECTED.topCars);
  assert.equal(new Set(INDEX.kitProductHandles).size, INDEX.kitProductHandles.length);
  assert.equal(INDEX.kitProductVehicleIds.length, EXPECTED.topCars);
  assert.equal(new Set(INDEX.kitProductVehicleIds).size, INDEX.kitProductVehicleIds.length);
  const resolved = new Set(
    INDEX.vehicles
      .filter((vehicle) => INDEX.kitProductVehicleIds.includes(vehicle.id))
      .map((vehicle) => kitHandle(vehicle)),
  );
  assert.equal(resolved.size, EXPECTED.topCars, 'a kit vehicle id names no vehicle in the index');
});

test('exactly one car per kit product links to a page, never a second trim on a shared handle', () => {
  const unbound = UNBOUND_INDEX;
  const links = kitPageLinks(unbound);
  assert.equal(links.length, EXPECTED.topCars);
  assert.deepEqual(new Set(links.map((link) => link.vehicle.id)), new Set(unbound.kitProductVehicleIds));
  assert.deepEqual(new Set(links.map((link) => link.handle)), new Set(importedHandles(REAL.top50Csv)));

  // A handle is make, model, years and series, so trims of one model share it.
  const byHandle = new Map();
  for (const vehicle of unbound.vehicles) {
    const handle = kitHandle(vehicle);
    const group = byHandle.get(handle) ?? [];
    group.push(vehicle);
    byHandle.set(handle, group);
  }
  const shared = [...byHandle.entries()].filter(([, group]) => group.length > 1);
  assert.ok(shared.length > 0, 'no model in the index shares a kit handle across trims');
  for (const [handle, group] of shared) {
    const linked = group.filter((vehicle) => unbound.kitProductVehicleIds.includes(vehicle.id));
    assert.ok(
      linked.length <= 1,
      `${String(linked.length)} trims of ${handle} link to the same kit page`,
    );
  }
});

test('a trim whose blades differ from the kit product takes the request path, not the kit page', () => {
  const unbound = UNBOUND_INDEX;
  const dmaxSx = vehicleByLabel(unbound, 'Isuzu D-Max 2020-2026 (RG) SX or LS-M Ute');
  const dmaxLs = vehicleByLabel(unbound, 'Isuzu D-Max 2020-2026 (RG) LS-U or X-TERRAIN');
  const bt50Xs = vehicleByLabel(unbound, 'Mazda BT-50 2021-2026 XS / XT (TF)');
  const bt50Curated = vehicleByLabel(unbound, 'Mazda BT-50 2021-2026 SP / XTR / GT / THUNDER (TF)');

  // Both pairs really do share one handle, which is how the bug got in.
  assert.equal(kitHandle(dmaxSx), kitHandle(dmaxLs));
  assert.equal(kitHandle(bt50Xs), kitHandle(bt50Curated));
  assert.notEqual(dmaxSx.front.driver.sku, dmaxLs.front.driver.sku);
  assert.notEqual(bt50Xs.front.driver.sku, bt50Curated.front.driver.sku);

  const sxCall = kitCall(unbound, buildKitView(unbound, dmaxSx));
  assert.equal(sxCall.kind, 'request');
  assert.equal(sxCall.href.includes('/products/'), false);
  assert.notEqual(sxCall.href, `/products/${kitHandle(dmaxSx)}`);

  const xsCall = kitCall(unbound, buildKitView(unbound, bt50Xs));
  assert.equal(xsCall.kind, 'request');
  assert.equal(xsCall.href.includes('/products/'), false);
  assert.notEqual(xsCall.href, `/products/${kitHandle(bt50Xs)}`);

  // The curated trim of each pair still gets its own kit page.
  for (const curated of [dmaxLs, bt50Curated]) {
    const call = kitCall(unbound, buildKitView(unbound, curated));
    assert.equal(call.kind, 'kit-page');
    assert.equal(call.href, `/products/${kitHandle(curated)}`);
  }
});

test('every linked car carries the blades and adaptor its kit product was built for', () => {
  const kits = importedKits(REAL.top50Csv);
  assert.equal(kits.size, EXPECTED.topCars);
  for (const { vehicle, handle } of kitPageLinks(UNBOUND_INDEX)) {
    const kit = kits.get(handle);
    assert.ok(kit !== undefined, `${handle} has no imported kit product`);
    assert.equal(kit.fitmentId, vehicle.id, `${handle} was built for another trim`);
    assert.equal(kit.driverSku, vehicle.front.driver.sku);
    assert.equal(kit.passengerSku, vehicle.front.kind === 'pair' ? vehicle.front.passenger.sku : '');
    assert.equal(kit.rearSku, vehicle.rear === null ? '' : vehicle.rear.bladeSku);
    assert.equal(kit.frontAdaptor, vehicle.front.adaptorCode);
    assert.equal(kit.rearAdaptor, vehicle.rear === null ? '' : vehicle.rear.adaptorCode);
  }
});

test('an unbound car with a kit page links to it, and one without never links a 404', () => {
  const unbound = UNBOUND_INDEX;
  const withPage = unbound.vehicles.find((vehicle) => unbound.kitProductVehicleIds.includes(vehicle.id));
  const withoutPage = unbound.vehicles.find(
    (vehicle) => !unbound.kitProductVehicleIds.includes(vehicle.id),
  );
  assert.ok(withPage !== undefined, 'expected a vehicle with a kit product page');
  assert.ok(withoutPage !== undefined, 'expected a vehicle without a kit product page');

  const pageView = buildKitView(unbound, withPage);
  assert.equal(pageView.bound, false);
  const pageCall = kitCall(unbound, pageView);
  assert.equal(pageCall.kind, 'kit-page');
  assert.equal(pageCall.href, `/products/${kitHandle(withPage)}`);

  const bareView = buildKitView(unbound, withoutPage);
  assert.equal(bareView.bound, false);
  // The blade sizes, SKUs and adaptor are still shown in full for this car.
  assert.ok(bareView.lines.length > 0);
  assert.ok(bareView.lines.every((line) => line.sku !== '' && line.sizeIn > 0));

  const bareCall = kitCall(unbound, bareView);
  assert.equal(bareCall.kind, 'request');
  assert.equal(bareCall.href.includes('/products/'), false);
  assert.equal(bareCall.href, `/pages/contact?vehicle=${encodeURIComponent(withoutPage.label)}`);
  assert.ok(bareCall.notice.includes('Need help ordering this exact kit'));

  // Rule 6: an unbound blade variant id is refused, never invented.
  assert.throws(
    () => buildCartAdd(unbound, withPage, { includeRear: false }),
    (error) => error instanceof CartError && error.code === 'unbound-variant',
  );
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
  const view = buildKitView(UNBOUND_INDEX, FULL_KIT_CAR);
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
  const view = buildKitView(UNBOUND_INDEX, FULL_KIT_CAR);
  const properties = buildKitProductAdd(view, 5551234, 'front').payload.items[0].properties;
  assert.equal(properties['Rear SKU'], undefined);
  assert.equal(properties.Kit, KIT_LABELS.front);
});

test('a kit product with no usable variant id is refused', () => {
  const view = buildKitView(UNBOUND_INDEX, FULL_KIT_CAR);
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

test('every top car product row imports with the default stock on hand', () => {
  assert.equal(INVENTORY_QTY, 100);
  const quantities = inventoryColumn(REAL.top50Csv);
  assert.ok(quantities.length > 0, 'top cars csv has no product rows');
  assert.equal(
    quantities.every((value) => value === String(INVENTORY_QTY)),
    true,
    `top cars csv ships a row without ${String(INVENTORY_QTY)} units`,
  );
});

test('the blade SKU import carries Matt opening stock and falls back to 100 for rare sizes', () => {
  const rows = parseCsv(REAL.skusCsv);
  const header = rows[0];
  const skuAt = header.indexOf('Variant SKU');
  const qtyAt = header.indexOf('Variant Inventory Qty');
  const priceAt = header.indexOf('Variant Price');
  const bySku = new Map(
    rows.slice(1).map((row) => [row[skuAt], { qty: row[qtyAt], price: row[priceAt] }]),
  );
  assert.equal(bySku.size, EXPECTED.skus);
  assert.deepEqual(bySku.get('12-FRONT'), { qty: '300', price: '29.50' });
  assert.deepEqual(bySku.get('16-FRONT'), { qty: '1500', price: '29.50' });
  assert.deepEqual(bySku.get('22-FRONT'), { qty: '1500', price: '29.50' });
  assert.deepEqual(bySku.get('12-WET'), { qty: '300', price: '49.50' });
  assert.deepEqual(bySku.get('22-WET'), { qty: '1500', price: '49.50' });
  assert.deepEqual(bySku.get('10-REAR'), { qty: '1000', price: '20.00' });
  assert.deepEqual(bySku.get('16-REAR'), { qty: '1000', price: '20.00' });
  assert.deepEqual(bySku.get('EF-BLADE-30IN'), { qty: '100', price: '29.95' });
  assert.equal(bySku.get('EF-REAR-9.5IN-10Q-HAVAL')?.qty, '100');
});
