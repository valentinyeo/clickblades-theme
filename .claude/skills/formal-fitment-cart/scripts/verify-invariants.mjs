#!/usr/bin/env node
/**
 * Formal verification of the Click Blades fitment and cart invariants.
 *
 * A shopper finds a car and pays for blades. Two failures cost money: a cart
 * line pointing at a Shopify variant that does not exist, and a line carrying
 * the wrong physical blade quantity. This script proves both cannot happen for
 * any of the 2,505 vehicle fitments or any of the 174 blade SKUs, and proves
 * the shipped data and the 50 launch cars still line up.
 *
 * Invariant 1: no unbound variant reaches checkout. Every vehicle and every kit
 *              option must be refused with `unbound-variant` while the index
 *              carries no Shopify variant ids.
 * Invariant 2: exact physical blade quantities. With unique numeric ids on all
 *              174 SKUs, every vehicle builds the exact front blades (2 for a
 *              dual-wiper car, 1 for a single-wiper ute, merged when the driver
 *              and passenger blade is the same SKU) and exactly one rear blade
 *              when the car has one, with no invalid or zero-quantity line.
 * Invariant 3: referential integrity and the exact top-50 fit. Every blade a
 *              vehicle references exists in the 174-SKU table, SKU codes are
 *              unique, and every row of the top-50 launch CSV matches its
 *              vehicle's blades, sizes and adaptors.
 *
 * Run with `node --experimental-strip-types <this file>`. `--self-test` breaks
 * an in-memory copy of the guard and the data and proves each invariant fails.
 */

import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { CartError, buildCartAdd } from '../../../../src/cart.ts';
import { decodeIndex } from '../../../../src/codec.ts';
import { adaptorKeyFor, indexProblems } from '../../../../src/fitment.ts';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO_ROOT = resolve(HERE, '../../../..');
const INDEX_PATH = join(REPO_ROOT, 'assets/cb-fitment-index.json');
const TOP_CARS_PATH = join(REPO_ROOT, 'docs/clickblades-top50-cars.csv');
const SKU_CSV_PATH = join(REPO_ROOT, 'docs/clickblades-shopify-skus.csv');

/** Counts the shipped index must carry. A change here is a data decision. */
const EXPECTED = { vehicles: 2505, skus: 174, topCars: 50 };

/** The first synthetic variant id. Real ids live above 9,000,000,000,000. */
const SYNTHETIC_VARIANT_BASE = 710_000_000_000;

/** How many failing cases one invariant prints before it summarises. */
const SAMPLE_LIMIT = 5;

const FRONT_POSITIONS = new Set(['Driver', 'Passenger']);

/** Counted assertions, keeping only a sample of the failures. */
class Collector {
  checks = 0;
  failures = 0;
  sample = [];

  check(ok, message) {
    this.checks += 1;
    if (!ok) {
      this.failures += 1;
      if (this.sample.length < SAMPLE_LIMIT) {
        this.sample.push(message);
      }
    }
    return ok;
  }

  absorb(other) {
    this.checks += other.checks;
    this.failures += other.failures;
    for (const message of other.sample) {
      if (this.sample.length < SAMPLE_LIMIT) {
        this.sample.push(message);
      }
    }
    return this;
  }

  get ok() {
    return this.failures === 0;
  }
}

/** Parse RFC 4180 CSV into rows of cells, quoted commas and newlines included. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n') {
      row.push(cell);
      cellsToRow(rows, row);
      row = [];
      cell = '';
    } else if (char !== '\r') {
      cell += char;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    cellsToRow(rows, row);
  }
  return rows;
}

function cellsToRow(rows, row) {
  if (row.some((cell) => cell !== '')) {
    rows.push(row);
  }
}

/** Read a CSV file into a header line and named row objects. */
function loadCsv(path) {
  const rows = parseCsv(readFileSync(path, 'utf8'));
  const header = rows[0] ?? [];
  return {
    header,
    rows: rows.slice(1).map((cells) => Object.fromEntries(header.map((name, index) => [name, cells[index] ?? '']))),
  };
}

/** Resolve one CSV column by prefix and fail loudly when it is missing. */
function column(header, prefix) {
  const matches = header.filter((name) => name.startsWith(prefix));
  if (matches.length !== 1) {
    throw new Error(`CSV header has ${matches.length} columns starting "${prefix}", expected 1`);
  }
  return matches[0];
}

function loadIndex() {
  // The shipped file stores one compact row per vehicle; decode it into the
  // same typed model the browser and the cart use before any invariant runs.
  return decodeIndex(JSON.parse(readFileSync(INDEX_PATH, 'utf8')));
}

function roundMoney(value) {
  return Math.round(value * 100) / 100;
}

function moneyCents(value) {
  return Math.round(value * 100);
}

function sortedNumbers(values) {
  return values.slice().sort((a, b) => a - b);
}

function sameNumbers(actual, expected) {
  return actual.length === expected.length && actual.every((value, index) => value === expected[index]);
}

function formatIds(ids) {
  return ids.length === 0 ? 'none' : ids.join(',');
}

// ---------------------------------------------------------------------------
// Invariant 1: no unbound variant checkout.
// ---------------------------------------------------------------------------

function refusesUnbound(index, vehicle, includeRear, build) {
  try {
    build(index, vehicle, { includeRear });
    return false;
  } catch (error) {
    return error instanceof CartError && error.code === 'unbound-variant';
  }
}

/**
 * While the index carries no Shopify variant ids, every vehicle and both kit
 * options must be refused. One escape is a cart line pointing at variant 0.
 */
function invariantNoUnboundCheckout(index, build = buildCartAdd) {
  const collector = new Collector();
  for (const vehicle of index.vehicles) {
    for (const includeRear of [false, true]) {
      collector.check(
        refusesUnbound(index, vehicle, includeRear, build),
        `${vehicle.id} escaped the unbound guard with includeRear=${String(includeRear)}`,
      );
    }
  }
  return collector;
}

// ---------------------------------------------------------------------------
// Invariant 2: exact physical blade quantities.
// ---------------------------------------------------------------------------

/** Bind a unique numeric variant id to every SKU, leaving the real index alone. */
function bindVariants(index) {
  const skuCatalog = {};
  const variantBySku = new Map();
  let next = SYNTHETIC_VARIANT_BASE;
  for (const [sku, blade] of Object.entries(index.skuCatalog)) {
    skuCatalog[sku] = { ...blade, variantId: next };
    variantBySku.set(sku, next);
    next += 1;
  }
  return { index: { ...index, skuCatalog }, variantBySku };
}

function expectedBlades(vehicle) {
  const front = [vehicle.front.driver.sku];
  if (vehicle.front.kind === 'pair') {
    front.push(vehicle.front.passenger.sku);
  }
  return front;
}

function checkOneVehicle(collector, bound, original, vehicle, build) {
  const label = vehicle.id;
  const frontSkus = expectedBlades(vehicle);
  const frontIds = frontSkus.map((sku) => bound.variantBySku.get(sku));
  const rearId = vehicle.rear === null ? null : bound.variantBySku.get(vehicle.rear.bladeSku);

  const result = build(bound.index, vehicle, { includeRear: true });
  const lines = result.payload.items;
  const frontLines = lines.filter((line) => FRONT_POSITIONS.has(line.properties.Position));
  const rearLines = lines.filter((line) => line.properties.Position === 'Rear');

  // Every line must be a valid, payable cart line.
  for (const line of lines) {
    collector.check(Number.isInteger(line.id) && line.id > 0, `${label}: invalid variant id ${String(line.id)}`);
    collector.check(
      Number.isInteger(line.quantity) && line.quantity >= 1,
      `${label}: invalid quantity ${String(line.quantity)} on position ${line.properties.Position}`,
    );
    collector.check(
      Object.keys(line.properties).sort().join('|') === 'Adaptor|Fits Vehicle|Position',
      `${label}: cart line properties are not the three agreed keys`,
    );
    collector.check(
      line.properties['Fits Vehicle'] === vehicle.label,
      `${label}: line names vehicle "${line.properties['Fits Vehicle']}" instead of "${vehicle.label}"`,
    );
  }

  // Exact front blades: one line per physical blade, right SKU, right position.
  collector.check(
    frontLines.length === frontSkus.length,
    `${label}: ${String(frontLines.length)} front lines for ${String(frontSkus.length)} front blades`,
  );
  collector.check(
    sameNumbers(sortedNumbers(frontLines.map((line) => line.id)), sortedNumbers(frontIds)),
    `${label}: front variant ids ${formatIds(sortedNumbers(frontLines.map((line) => line.id)))} != ${formatIds(sortedNumbers(frontIds))}`,
  );
  const frontQuantity = frontLines.reduce((total, line) => total + line.quantity, 0);
  collector.check(
    frontQuantity === frontSkus.length,
    `${label}: front quantity ${String(frontQuantity)} != ${String(frontSkus.length)} physical blades`,
  );

  // A same-size pair must merge onto one variant id worth two blades, which is
  // what Shopify's own cart does on add, and nothing else may join it.
  const merged = new Map();
  for (const line of frontLines) {
    merged.set(line.id, (merged.get(line.id) ?? 0) + line.quantity);
  }
  const distinctFrontSkus = new Set(frontSkus).size;
  collector.check(
    merged.size === distinctFrontSkus,
    `${label}: ${String(merged.size)} front variant ids for ${String(distinctFrontSkus)} distinct front SKUs`,
  );
  for (const [id, quantity] of merged) {
    const expectedQuantity = frontIds.filter((frontId) => frontId === id).length;
    collector.check(
      quantity === expectedQuantity,
      `${label}: variant ${String(id)} carries ${String(quantity)} blades, expected ${String(expectedQuantity)}`,
    );
  }
  if (vehicle.front.kind === 'pair' && vehicle.front.driver.sku === vehicle.front.passenger.sku) {
    collector.check(merged.size === 1, `${label}: identical front blades did not merge onto one variant id`);
  }

  // Position labels must match where the blade physically mounts.
  const frontPositions = frontLines.map((line) => line.properties.Position).sort();
  const wantPositions = vehicle.front.kind === 'pair' ? ['Driver', 'Passenger'] : ['Driver'];
  collector.check(
    frontPositions.join('|') === wantPositions.join('|'),
    `${label}: front positions ${frontPositions.join('|')} != ${wantPositions.join('|')}`,
  );

  const frontAdaptor = original.adaptors[adaptorKeyFor('front', vehicle.front.adaptorCode)];
  for (const line of frontLines) {
    collector.check(
      line.properties.Adaptor === frontAdaptor?.label,
      `${label}: front adaptor "${line.properties.Adaptor}" != "${String(frontAdaptor?.label)}"`,
    );
  }

  // Exactly one rear blade when the car has one, and never one when it does not.
  if (vehicle.rear === null) {
    collector.check(rearLines.length === 0, `${label}: ${String(rearLines.length)} rear lines without a rear fitment`);
    collector.check(
      result.notes.some((note) => note.code === 'rear-not-mapped'),
      `${label}: no rear fitment and no rear-not-mapped note`,
    );
  } else {
    collector.check(
      rearLines.length === 1,
      `${label}: ${String(rearLines.length)} rear lines for a car with a rear blade`,
    );
    const rearLine = rearLines[0];
    if (rearLine !== undefined) {
      collector.check(rearLine.id === rearId, `${label}: rear variant ${String(rearLine.id)} != ${String(rearId)}`);
      collector.check(rearLine.quantity === 1, `${label}: rear quantity ${String(rearLine.quantity)} != 1`);
      const rearAdaptor = original.adaptors[adaptorKeyFor('rear', vehicle.rear.adaptorCode)];
      collector.check(
        rearLine.properties.Adaptor === rearAdaptor?.label,
        `${label}: rear adaptor "${rearLine.properties.Adaptor}" != "${String(rearAdaptor?.label)}"`,
      );
    }
  }

  // The price the customer sees must be the sum of the blades that shipped.
  const skus = vehicle.rear === null ? frontSkus : [...frontSkus, vehicle.rear.bladeSku];
  const expectedSubtotal = roundMoney(skus.reduce((total, sku) => total + original.skuCatalog[sku].priceAud, 0));
  collector.check(
    moneyCents(result.subtotalAud) === moneyCents(expectedSubtotal),
    `${label}: subtotal ${String(result.subtotalAud)} != ${String(expectedSubtotal)}`,
  );

  // Front-only kit: the same front blades, never a rear line.
  const frontOnly = build(bound.index, vehicle, { includeRear: false });
  collector.check(
    frontOnly.payload.items.length === frontSkus.length &&
      frontOnly.payload.items.every((line) => line.properties.Position !== 'Rear'),
    `${label}: front-only kit built ${String(frontOnly.payload.items.length)} lines for ${String(frontSkus.length)} blades`,
  );
}

/**
 * With every SKU bound, each vehicle must produce exactly the blades its data
 * names, one line per physical blade, and one rear blade only when present.
 */
function invariantExactQuantities(bound, original, build = buildCartAdd) {
  const collector = new Collector();
  const ids = [...bound.variantBySku.values()];
  collector.check(new Set(ids).size === ids.length, 'two blade SKUs share one synthetic variant id');
  collector.check(ids.length === EXPECTED.skus, `${String(ids.length)} bound SKUs, expected ${String(EXPECTED.skus)}`);
  for (const vehicle of bound.index.vehicles) {
    checkOneVehicle(collector, bound, original, vehicle, build);
  }
  return collector;
}

// ---------------------------------------------------------------------------
// Invariant 3: referential integrity and the exact top-50 fit.
// ---------------------------------------------------------------------------

/** Every blade and adaptor a vehicle points at must exist, and SKU codes must be unique. */
function invariantReferentialIntegrity(index, topRows, topHeader) {
  const collector = new Collector();
  const integrity = indexProblems(index);
  collector.check(
    integrity.length === 0,
    `indexProblems: ${integrity.slice(0, 3).join('; ')}${integrity.length > 3 ? ` (+${String(integrity.length - 3)} more)` : ''}`,
  );
  collector.check(
    index.vehicles.length === EXPECTED.vehicles,
    `${String(index.vehicles.length)} vehicles in the index, expected ${String(EXPECTED.vehicles)}`,
  );

  const entries = Object.entries(index.skuCatalog);
  collector.check(entries.length === EXPECTED.skus, `${String(entries.length)} SKUs, expected ${String(EXPECTED.skus)}`);
  const codes = new Set();
  for (const [key, blade] of entries) {
    collector.check(key === blade.sku, `skuCatalog key ${key} does not match blade.sku ${blade.sku}`);
    collector.check(!codes.has(blade.sku), `duplicate SKU code ${blade.sku}`);
    codes.add(blade.sku);
    collector.check(
      blade.role === 'front' || blade.role === 'rear',
      `${blade.sku} has unknown role ${String(blade.role)}`,
    );
    collector.check(
      Number.isFinite(blade.sizeIn) && blade.sizeIn > 0,
      `${blade.sku} has no imperial size`,
    );
    collector.check(
      Number.isFinite(blade.priceAud) && blade.priceAud > 0,
      `${blade.sku} has no AUD price`,
    );
  }

  for (const vehicle of index.vehicles) {
    const driver = index.skuCatalog[vehicle.front.driver.sku];
    collector.check(driver !== undefined, `${vehicle.id} references unknown driver SKU ${vehicle.front.driver.sku}`);
    if (driver !== undefined) {
      collector.check(driver.role === 'front', `${vehicle.id} mounts rear blade ${driver.sku} at the front`);
    }
    if (vehicle.front.kind === 'pair') {
      const passenger = index.skuCatalog[vehicle.front.passenger.sku];
      collector.check(
        passenger !== undefined,
        `${vehicle.id} references unknown passenger SKU ${vehicle.front.passenger.sku}`,
      );
      if (passenger !== undefined) {
        collector.check(passenger.role === 'front', `${vehicle.id} mounts rear blade ${passenger.sku} at the front`);
      }
    }
    collector.check(
      index.adaptors[adaptorKeyFor('front', vehicle.front.adaptorCode)] !== undefined,
      `${vehicle.id} references unknown front adaptor ${vehicle.front.adaptorCode}`,
    );
    if (vehicle.rear !== null) {
      const rear = index.skuCatalog[vehicle.rear.bladeSku];
      collector.check(rear !== undefined, `${vehicle.id} references unknown rear SKU ${vehicle.rear.bladeSku}`);
      if (rear !== undefined) {
        collector.check(rear.role === 'rear', `${vehicle.id} mounts front blade ${rear.sku} at the rear`);
      }
      collector.check(
        index.adaptors[adaptorKeyFor('rear', vehicle.rear.adaptorCode)] !== undefined,
        `${vehicle.id} references unknown rear adaptor ${vehicle.rear.adaptorCode}`,
      );
    }
  }

  // The shipped blade import CSV and the index must describe the same 174 SKUs.
  const skuCsv = loadCsv(SKU_CSV_PATH);
  const skuColumn = column(skuCsv.header, 'Variant SKU');
  const csvCodes = new Set(skuCsv.rows.map((row) => row[skuColumn]));
  collector.check(skuCsv.rows.length === EXPECTED.skus, `${String(skuCsv.rows.length)} blade CSV rows, expected ${String(EXPECTED.skus)}`);
  collector.check(csvCodes.size === skuCsv.rows.length, 'blade CSV repeats a variant SKU');
  for (const code of csvCodes) {
    collector.check(codes.has(code), `blade CSV SKU ${code} is not in the blade catalogue`);
  }
  for (const code of codes) {
    collector.check(csvCodes.has(code), `blade catalogue SKU ${code} is not in the blade CSV`);
  }

  // Every top-50 row must match the exact blades, adaptors, sizes and years.
  const fitmentColumn = column(topHeader, 'Metafield: custom.fitment_id');
  const driverColumn = column(topHeader, 'Metafield: custom.blade_sku_driver');
  const passengerColumn = column(topHeader, 'Metafield: custom.blade_sku_passenger');
  const rearColumn = column(topHeader, 'Metafield: custom.blade_sku_rear');
  const frontAdaptorColumn = column(topHeader, 'Metafield: custom.adaptor_code_front');
  const rearAdaptorColumn = column(topHeader, 'Metafield: custom.adaptor_code_rear');
  const makeColumn = column(topHeader, 'Metafield: custom.vehicle_make');
  const modelColumn = column(topHeader, 'Metafield: custom.vehicle_model');
  const seriesColumn = column(topHeader, 'Metafield: custom.vehicle_series');
  const bodyColumn = column(topHeader, 'Metafield: custom.vehicle_body');
  const yearFromColumn = column(topHeader, 'Metafield: custom.year_from');
  const yearToColumn = column(topHeader, 'Metafield: custom.year_to');

  const byId = new Map(index.vehicles.map((vehicle) => [vehicle.id, vehicle]));
  const covered = new Set();
  for (const row of topRows) {
    const handle = row.Handle ?? '(no handle)';
    const fitmentId = row[fitmentColumn];
    const vehicle = byId.get(fitmentId);
    if (!collector.check(vehicle !== undefined, `top-50 row ${handle} references unknown fitment id ${fitmentId}`)) {
      continue;
    }
    covered.add(fitmentId);
    const expected = {
      make: vehicle.make,
      model: vehicle.model,
      series: vehicle.series,
      body: vehicle.body,
      yearFrom: String(vehicle.yearFrom),
      yearTo: String(vehicle.yearTo),
      driver: vehicle.front.driver.sku,
      passenger: vehicle.front.kind === 'pair' ? vehicle.front.passenger.sku : '',
      rear: vehicle.rear === null ? '' : vehicle.rear.bladeSku,
      frontAdaptor: vehicle.front.adaptorCode,
      rearAdaptor: vehicle.rear === null ? '' : vehicle.rear.adaptorCode,
    };
    const actual = {
      make: row[makeColumn],
      model: row[modelColumn],
      series: row[seriesColumn],
      body: row[bodyColumn],
      yearFrom: row[yearFromColumn],
      yearTo: row[yearToColumn],
      driver: row[driverColumn],
      passenger: row[passengerColumn],
      rear: row[rearColumn],
      frontAdaptor: row[frontAdaptorColumn],
      rearAdaptor: row[rearAdaptorColumn],
    };
    for (const field of Object.keys(expected)) {
      collector.check(
        actual[field] === expected[field],
        `top-50 row ${handle} ${field} "${actual[field]}" != "${expected[field]}"`,
      );
    }
  }
  collector.check(
    covered.size === EXPECTED.topCars,
    `top-50 CSV covers ${String(covered.size)} cars, expected ${String(EXPECTED.topCars)}`,
  );
  return collector;
}

// ---------------------------------------------------------------------------
// Self-test: break an in-memory copy of the guard and the data.
// ---------------------------------------------------------------------------

/**
 * Import a copy of the cart guard from a temp dir with text mutations applied.
 * The shipped `src/cart.ts` is never touched; the copy proves the invariant
 * fails when the guard is broken.
 */
async function importMutatedCart(mutations) {
  const dir = mkdtempSync(join(tmpdir(), 'cb-formal-fitment-'));
  try {
    for (const file of ['cart.ts', 'fitment.ts', 'types.ts']) {
      copyFileSync(join(REPO_ROOT, 'src', file), join(dir, file));
    }
    const path = join(dir, 'cart.ts');
    let source = readFileSync(path, 'utf8');
    for (const [from, to] of mutations) {
      const next = source.replace(from, to);
      if (next === source) {
        throw new Error(`self-test mutation anchor moved in src/cart.ts: ${from.trim().split('\n')[0]}`);
      }
      source = next;
    }
    writeFileSync(path, source);
    return await import(`${pathToFileURL(path).href}?self-test=${String(Date.now())}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function mutateIndex(index, mutate) {
  const clone = structuredClone(index);
  mutate(clone);
  return clone;
}

function cloneIndex(index) {
  return structuredClone(index);
}

async function selfTest(index, bound, topRows, topHeader) {
  const results = [];
  const record = (name, ok, detail) => {
    results.push({ name, ok, detail });
  };

  // Invariant 1 must fail when the guard lets a zero variant id through.
  const escaping = await importMutatedCart([
    ['if (!isShopifyVariantId(raw)) {', 'if (false) {'],
    ['  return raw;', '  return (raw ?? 0);'],
  ]);
  const escaped = invariantNoUnboundCheckout(index, escaping.buildCartAdd);
  record(
    'unbound guard accepts variant 0',
    escaped.failures === index.vehicles.length * 2,
    `${String(escaped.failures)} escapes caught, expected ${String(index.vehicles.length * 2)}`,
  );

  // Invariant 2 must fail when a front blade is dropped from the payload.
  const dropping = await importMutatedCart([
    ["      addFront(front.passenger, 'Passenger');\n", ''],
  ]);
  const dropped = invariantExactQuantities(bound, index, dropping.buildCartAdd);
  record('guard drops the passenger blade', dropped.failures > 0, `${String(dropped.failures)} quantity failures caught`);

  // Invariant 2 must fail on a zero-quantity line.
  const zeroed = await importMutatedCart([['    quantity: 1,', '    quantity: 0,']]);
  const zeroLines = invariantExactQuantities(bound, index, zeroed.buildCartAdd);
  record('guard emits a zero-quantity line', zeroLines.failures > 0, `${String(zeroLines.failures)} invalid-line failures caught`);

  // Invariant 2 must fail when two blade SKUs share one Shopify variant id.
  const colliding = mutateIndex(bound, (copy) => {
    const skus = Object.keys(copy.index.skuCatalog);
    const [first, second] = skus;
    copy.index.skuCatalog[second] = { ...copy.index.skuCatalog[second], variantId: copy.index.skuCatalog[first].variantId };
  });
  const collisions = invariantExactQuantities(colliding, index);
  record('two blade SKUs share one variant id', collisions.failures > 0, `${String(collisions.failures)} binding failures caught`);

  // Invariant 3 must fail on a vehicle pointing at a blade that does not exist.
  const brokenReference = mutateIndex(index, (copy) => {
    copy.vehicles[0].front.driver.sku = 'EF-BLADE-NOT-A-SKU';
  });
  const references = invariantReferentialIntegrity(brokenReference, topRows, topHeader);
  record('vehicle references a missing blade SKU', references.failures > 0, `${String(references.failures)} reference failures caught`);

  // Invariant 3 must fail on a duplicated SKU code.
  const duplicated = mutateIndex(index, (copy) => {
    const skus = Object.keys(copy.skuCatalog);
    copy.skuCatalog[skus[0]] = { ...copy.skuCatalog[skus[0]], sku: skus[1] };
  });
  const duplicates = invariantReferentialIntegrity(duplicated, topRows, topHeader);
  record('two catalogue entries share one SKU code', duplicates.failures > 0, `${String(duplicates.failures)} code failures caught`);

  // Invariant 3 must fail when a top-50 row names the wrong blade.
  const driverColumn = column(topHeader, 'Metafield: custom.blade_sku_driver');
  const wrongRows = topRows.map((row, index_) =>
    index_ === 0 ? { ...row, [driverColumn]: 'EF-BLADE-NOT-A-SKU' } : row,
  );
  const wrongFit = invariantReferentialIntegrity(index, wrongRows, topHeader);
  record('top-50 row names the wrong driver blade', wrongFit.failures > 0, `${String(wrongFit.failures)} fit failures caught`);

  return results;
}

// ---------------------------------------------------------------------------
// Report.
// ---------------------------------------------------------------------------

function printInvariant(number, name, collector, summary) {
  const status = collector.ok ? 'OK' : 'FAIL';
  const detail = collector.ok ? summary : `${String(collector.failures)} of ${String(collector.checks)} checks failed`;
  console.log(`${status} invariant-${String(number)} ${name}: ${detail}`);
  if (!collector.ok) {
    for (const problem of collector.sample) {
      console.log(`     ${problem}`);
    }
    if (collector.failures > collector.sample.length) {
      console.log(`     (+${String(collector.failures - collector.sample.length)} more)`);
    }
  }
  return collector.ok;
}

async function main() {
  const withSelfTest = process.argv.includes('--self-test');
  const index = loadIndex();
  const topCars = loadCsv(TOP_CARS_PATH);
  const bound = bindVariants(cloneIndex(index));

  const unboundReport = invariantNoUnboundCheckout(index);
  const quantityReport = invariantExactQuantities(bound, index);
  const integrityReport = invariantReferentialIntegrity(index, topCars.rows, topCars.header);

  const pairCount = index.vehicles.filter((vehicle) => vehicle.front.kind === 'pair').length;
  const singleCount = index.vehicles.length - pairCount;
  const rearCount = index.vehicles.filter((vehicle) => vehicle.rear !== null).length;

  let ok = true;
  ok = printInvariant(
    1,
    'no-unbound-variant',
    unboundReport,
    `${String(index.vehicles.length)} vehicles x 2 kit options refused with unbound-variant, 0 escapes`,
  ) && ok;
  ok = printInvariant(
    2,
    'exact-blade-quantities',
    quantityReport,
    `${String(index.vehicles.length)} vehicles (${String(pairCount)} pairs, ${String(singleCount)} singles, ${String(rearCount)} with a rear blade) x ${String(EXPECTED.skus)} bound SKUs, 0 bad lines`,
  ) && ok;
  ok = printInvariant(
    3,
    'referential-integrity-top50',
    integrityReport,
    `${String(EXPECTED.skus)} unique SKUs, ${String(index.vehicles.length)} vehicles, ${String(topCars.rows.length)} top-50 rows over ${String(EXPECTED.topCars)} cars, 0 problems`,
  ) && ok;

  if (withSelfTest) {
    const results = await selfTest(index, bound, topCars.rows, topCars.header);
    for (const result of results) {
      console.log(`${result.ok ? 'OK' : 'FAIL'} self-test ${result.name}: ${result.detail}`);
      ok = result.ok && ok;
    }
    console.log(
      ok
        ? `OK self-test: ${String(results.length)} mutations, each caught by the invariant it breaks`
        : `FAIL self-test: ${String(results.filter((result) => !result.ok).length)} mutations went undetected`,
    );
  }

  console.log(ok ? 'formal fitment-cart verification passed' : 'formal fitment-cart verification FAILED');
  return ok ? 0 : 1;
}

process.exitCode = await main();
