/**
 * Fitment and cart tests.
 *
 * Two layers: a hand-built fixture index proves the cart payload rules exactly,
 * and the real compiled index proves the shipped data holds up (coverage,
 * duplicate keys, single-wiper vehicles, tbc adaptors, decimal rear sizes).
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { compileCatalog, EXPECTED, STORE } from '../scripts/build-catalog.mjs';
import { buildCartAdd, CartError, isShopifyVariantId, toVariantId } from '../src/cart.ts';
import {
  adaptorKeyFor,
  assertIndexIntegrity,
  findVehicles,
  indexProblems,
  listMakes,
  listModels,
  listYears,
  resolveVehicle,
} from '../src/fitment.ts';

// ---------------------------------------------------------------------------
// Fixture index: every variant is bound, so the happy path can be asserted.
// ---------------------------------------------------------------------------

const ADAPTORS = {
  [adaptorKeyFor('front', 'aero')]: {
    code: 'aero',
    sku: 'EF-ADP-AERO',
    label: 'Front Aero',
    position: 'front',
    arm: 'hook',
    needsStaffCheck: false,
  },
  [adaptorKeyFor('front', 'tbc')]: {
    code: 'tbc',
    sku: 'EF-ADP-TBC',
    label: 'Needs staff check',
    position: 'front',
    arm: '',
    needsStaffCheck: true,
  },
  [adaptorKeyFor('rear', 'frame')]: {
    code: 'frame',
    sku: 'EF-ADP-FRAME',
    label: 'Rear Frame',
    position: 'rear',
    arm: 'hook',
    needsStaffCheck: false,
  },
  [adaptorKeyFor('rear', 'tbc')]: {
    code: 'tbc',
    sku: 'EF-ADP-TBC',
    label: 'Needs staff check',
    position: 'rear',
    arm: '',
    needsStaffCheck: true,
  },
};

const SKU_CATALOG = {
  'EF-BLADE-24IN': { sku: 'EF-BLADE-24IN', role: 'front', sizeIn: 24, priceAud: 26.95, variantId: 1001 },
  'EF-BLADE-19IN': { sku: 'EF-BLADE-19IN', role: 'front', sizeIn: 19, priceAud: 19.95, variantId: 1002 },
  'EF-BLADE-22IN': { sku: 'EF-BLADE-22IN', role: 'front', sizeIn: 22, priceAud: 22.95, variantId: 1003 },
  'EF-BLADE-16IN': { sku: 'EF-BLADE-16IN', role: 'front', sizeIn: 16, priceAud: 19.95, variantId: 1004 },
  'EF-REAR-12IN-FRAME': {
    sku: 'EF-REAR-12IN-FRAME',
    role: 'rear',
    sizeIn: 12,
    priceAud: 16.95,
    variantId: 2001,
  },
  'EF-REAR-9.5IN-10Q-HAVAL': {
    sku: 'EF-REAR-9.5IN-10Q-HAVAL',
    role: 'rear',
    sizeIn: 9.5,
    priceAud: 14.95,
    variantId: 2002,
  },
};

function vehicle(overrides) {
  return {
    id: 'fixture',
    make: 'Toyota',
    model: 'Hilux',
    series: 'AN120',
    body: 'Ute',
    yearFrom: 2015,
    yearTo: 2025,
    label: 'Toyota Hilux 2015-2025 (AN120) Ute',
    front: {
      kind: 'pair',
      driver: { in: 24, mm: 600, sku: 'EF-BLADE-24IN' },
      passenger: { in: 19, mm: 475, sku: 'EF-BLADE-19IN' },
      adaptorCode: 'aero',
      videoSlot: 'video-front-aero',
    },
    rear: {
      rearIn: 12,
      rearMm: 300,
      bladeSku: 'EF-REAR-12IN-FRAME',
      adaptorCode: 'frame',
      videoSlot: 'video-rear-frame',
    },
    ...overrides,
  };
}

const FIXTURE_INDEX = {
  version: 1,
  store: STORE,
  currency: 'AUD',
  sourceRows: 1,
  skuCatalog: SKU_CATALOG,
  adaptors: ADAPTORS,
  vehicles: [vehicle({})],
};

test('the fixture index passes its own integrity check', () => {
  assert.deepEqual(indexProblems(FIXTURE_INDEX), []);
  assertIndexIntegrity(FIXTURE_INDEX);
});

test('a front and rear kit builds the exact three line cart payload', () => {
  const result = buildCartAdd(FIXTURE_INDEX, FIXTURE_INDEX.vehicles[0], { includeRear: true });

  assert.deepEqual(result.payload, {
    items: [
      {
        id: 1001,
        quantity: 1,
        properties: { 'Fits Vehicle': 'Toyota Hilux 2015-2025 (AN120) Ute', Position: 'Driver', Adaptor: 'Front Aero' },
      },
      {
        id: 1002,
        quantity: 1,
        properties: { 'Fits Vehicle': 'Toyota Hilux 2015-2025 (AN120) Ute', Position: 'Passenger', Adaptor: 'Front Aero' },
      },
      {
        id: 2001,
        quantity: 1,
        properties: { 'Fits Vehicle': 'Toyota Hilux 2015-2025 (AN120) Ute', Position: 'Rear', Adaptor: 'Rear Frame' },
      },
    ],
  });
  assert.equal(result.subtotalAud, 63.85);
  assert.deepEqual(result.notes, []);
  assert.equal(JSON.stringify(result.payload.items[0].properties).split(',').length, 3);
});

test('the front only kit leaves the rear out', () => {
  const result = buildCartAdd(FIXTURE_INDEX, FIXTURE_INDEX.vehicles[0], { includeRear: false });
  assert.equal(result.payload.items.length, 2);
  assert.equal(result.subtotalAud, 46.9);
});

test('an equal size front pair stays two distinct lines', () => {
  const equalPair = vehicle({
    front: {
      kind: 'pair',
      driver: { in: 22, mm: 550, sku: 'EF-BLADE-22IN' },
      passenger: { in: 22, mm: 550, sku: 'EF-BLADE-22IN' },
      adaptorCode: 'aero',
      videoSlot: null,
    },
    rear: null,
  });
  const result = buildCartAdd(FIXTURE_INDEX, equalPair, { includeRear: false });
  assert.equal(result.payload.items.length, 2);
  assert.equal(result.payload.items[0].id, result.payload.items[1].id);
  assert.deepEqual(
    result.payload.items.map((item) => item.properties.Position),
    ['Driver', 'Passenger'],
  );
});

test('a single wiper vehicle builds one front line', () => {
  const single = vehicle({
    front: {
      kind: 'single',
      driver: { in: 19, mm: 475, sku: 'EF-BLADE-19IN' },
      adaptorCode: 'aero',
      videoSlot: null,
    },
    rear: null,
  });
  const result = buildCartAdd(FIXTURE_INDEX, single, { includeRear: true });
  assert.equal(result.payload.items.length, 1);
  assert.equal(result.payload.items[0].properties.Position, 'Driver');
  assert.deepEqual(
    result.notes.map((note) => note.code),
    ['rear-not-mapped'],
  );
});

test('a tbc adaptor still builds the line and raises a staff check note', () => {
  const tbcFront = vehicle({
    front: {
      kind: 'pair',
      driver: { in: 24, mm: 600, sku: 'EF-BLADE-24IN' },
      passenger: { in: 19, mm: 475, sku: 'EF-BLADE-19IN' },
      adaptorCode: 'tbc',
      videoSlot: null,
    },
    rear: {
      rearIn: 12,
      rearMm: 300,
      bladeSku: 'EF-REAR-12IN-FRAME',
      adaptorCode: 'tbc',
      videoSlot: null,
    },
  });
  const result = buildCartAdd(FIXTURE_INDEX, tbcFront, { includeRear: true });
  assert.deepEqual(
    result.notes.map((note) => note.code).sort(),
    ['staff-check-front-adaptor', 'staff-check-rear-adaptor'],
  );
  assert.equal(result.payload.items[0].properties.Adaptor, 'Needs staff check');
});

test('an unbound variant id is refused, never guessed', () => {
  const unbound = {
    ...FIXTURE_INDEX,
    skuCatalog: {
      ...SKU_CATALOG,
      'EF-BLADE-24IN': { ...SKU_CATALOG['EF-BLADE-24IN'], variantId: null },
    },
  };
  assert.throws(
    () => buildCartAdd(unbound, FIXTURE_INDEX.vehicles[0], { includeRear: false }),
    (error) => error instanceof CartError && error.code === 'unbound-variant',
  );
  assert.equal(isShopifyVariantId(0), false);
  assert.equal(isShopifyVariantId(null), false);
  assert.equal(isShopifyVariantId(1001), true);
  assert.throws(() => toVariantId(null, 'EF-BLADE-24IN'), CartError);
});

test('a rear adaptor used at the front is refused', () => {
  const swapped = vehicle({
    front: {
      kind: 'single',
      driver: { in: 24, mm: 600, sku: 'EF-BLADE-24IN' },
      adaptorCode: 'frame',
      videoSlot: null,
    },
    rear: null,
  });
  assert.throws(
    () => buildCartAdd(FIXTURE_INDEX, swapped, { includeRear: false }),
    (error) => error instanceof CartError && error.code === 'unknown-adaptor',
  );
});

test('an unknown SKU is refused', () => {
  const broken = vehicle({
    front: {
      kind: 'single',
      driver: { in: 12, mm: 300, sku: 'EF-BLADE-12IN' },
      adaptorCode: 'aero',
      videoSlot: null,
    },
    rear: null,
  });
  assert.throws(
    () => buildCartAdd(FIXTURE_INDEX, broken, { includeRear: false }),
    (error) => error instanceof CartError && error.code === 'unknown-sku',
  );
});

test('an unknown vehicle id is refused', () => {
  assert.throws(
    () => resolveVehicle(FIXTURE_INDEX, 'nope'),
    (error) => error.code === 'unknown-vehicle',
  );
});

test('integrity reports a duplicate fitment key instead of shipping it', () => {
  const twins = {
    ...FIXTURE_INDEX,
    vehicles: [vehicle({ id: 'a' }), vehicle({ id: 'b' })],
  };
  const problems = indexProblems(twins);
  assert.ok(problems.some((problem) => problem.includes('duplicate fitment key')));
});

// ---------------------------------------------------------------------------
// Real compiled index
// ---------------------------------------------------------------------------

const REAL = compileCatalog();

/** Bind every real SKU to a fake numeric variant id so the cart path can be walked. */
function bindVariants(index) {
  const skuCatalog = {};
  let next = 5000;
  for (const [sku, entry] of Object.entries(index.skuCatalog)) {
    next += 1;
    skuCatalog[sku] = { ...entry, variantId: next };
  }
  return { ...index, skuCatalog };
}

test('the real index covers every source row without a key conflict', () => {
  assert.equal(REAL.index.sourceRows, EXPECTED.sourceRows);
  assert.equal(REAL.stats.vehicles, EXPECTED.vehicles);
  assert.equal(REAL.stats.makes, EXPECTED.makes);
  assert.equal(REAL.stats.skus, EXPECTED.skus);
  assert.equal(REAL.stats.adaptors, EXPECTED.adaptors);
  assert.equal(REAL.index.store, STORE);
  assert.deepEqual(indexProblems(REAL.index), []);
});

test('the real index keeps one shipped duplicate row out of the vehicle list', () => {
  assert.equal(REAL.stats.duplicates, 1);
  assert.equal(REAL.duplicates[0].label, 'Subaru Impreza WRX 2007-2013 (GE) Sedan');
});

test('the Nissan Pulsar N14 keeps its 2 door and 4 door hatches apart', () => {
  const pulsars = findVehicles(REAL.index, { make: 'Nissan', model: 'Pulsar', year: 1992 });
  const hatches = pulsars.filter((entry) => entry.series === 'N14' && entry.body.startsWith('Hatch'));
  assert.equal(hatches.length, 2);
  const bodies = hatches.map((entry) => entry.body).sort();
  assert.deepEqual(bodies, ['Hatch 2 Door', 'Hatch 4 Door']);
  assert.notEqual(hatches[0].id, hatches[1].id);
});

test('make, model and year lookups answer a real car', () => {
  const makes = listMakes(REAL.index);
  assert.ok(makes.includes('Toyota'));
  assert.ok(makes.includes('BYD'));
  const models = listModels(REAL.index, 'Toyota');
  assert.ok(models.includes('Hilux'));
  const years = listYears(REAL.index, 'Toyota', 'Hilux');
  assert.ok(years.length > 0);
  const newest = Math.max(...years);
  const matches = findVehicles(REAL.index, { make: 'Toyota', model: 'Hilux', year: newest });
  assert.ok(matches.length >= 1);
  assert.ok(matches.every((entry) => newest >= entry.yearFrom && newest <= entry.yearTo));
});

test('a single wiper truck builds one front line from real data', () => {
  const singles = REAL.index.vehicles.filter((entry) => entry.front.kind === 'single');
  assert.ok(singles.length >= 28, `expected at least 28 single wiper vehicles, found ${String(singles.length)}`);
  const truck = singles[0];
  const result = buildCartAdd(bindVariants(REAL.index), truck, { includeRear: true });
  assert.equal(result.payload.items.length, 1);
  assert.equal(result.payload.items[0].properties.Position, 'Driver');
});

test('real variant ids are unbound, so the cart refuses to invent one', () => {
  const anyVehicle = REAL.index.vehicles[0];
  assert.ok(anyVehicle !== undefined);
  assert.throws(
    () => buildCartAdd(REAL.index, anyVehicle, { includeRear: false }),
    (error) => error instanceof CartError && error.code === 'unbound-variant',
  );
});

test('the 25 adaptor TBC rows all build with a staff check note', () => {
  const staffCheck = REAL.index.vehicles.filter(
    (entry) =>
      entry.front.adaptorCode === 'tbc' || (entry.rear !== null && entry.rear.adaptorCode === 'tbc'),
  );
  assert.equal(staffCheck.length, EXPECTED.staffCheck);

  // Bind the variants so the tbc path can be walked end to end.
  const sample = staffCheck[0];
  const result = buildCartAdd(bindVariants(REAL.index), sample, { includeRear: sample.rear !== null });
  const codes = result.notes.map((note) => note.code);
  assert.equal(codes.includes('staff-check-front-adaptor'), sample.front.adaptorCode === 'tbc');
  assert.equal(
    codes.includes('staff-check-rear-adaptor'),
    sample.rear !== null && sample.rear.adaptorCode === 'tbc',
  );
  assert.ok(result.notes.length >= 1);
  assert.ok(result.payload.items.some((item) => item.properties.Adaptor === 'Needs staff check'));
  assert.equal(
    result.payload.items.length,
    (sample.front.kind === 'pair' ? 2 : 1) + (sample.rear === null ? 0 : 1),
  );
});

test('the decimal 9.5 rear blade survives into the index', () => {
  const decimals = REAL.index.vehicles.filter((entry) => entry.rear !== null && entry.rear.rearIn === 9.5);
  assert.ok(decimals.length >= 1);
  const sku = decimals[0].rear.bladeSku;
  assert.equal(REAL.index.skuCatalog[sku].sizeIn, 9.5);
});

test('front and rear adaptors with the same code stay separate entries', () => {
  assert.notEqual(adaptorKeyFor('front', 'frame'), adaptorKeyFor('rear', 'frame'));
  assert.ok(REAL.index.adaptors[adaptorKeyFor('front', 'frame')].position === 'front');
  assert.ok(REAL.index.adaptors[adaptorKeyFor('rear', 'frame')].position === 'rear');
});

test('the staff review sheet carries every source row and lists the tbc rows first', () => {
  const lines = REAL.staffReviewCsv.trimEnd().split('\n');
  assert.equal(lines.length - 1, EXPECTED.sourceRows);
  const firstIssue = lines[1].split(',')[1];
  assert.ok(firstIssue.includes('TBC'), `expected a TBC row first, found ${firstIssue}`);
});

test('the generated docs carry no partner URL', () => {
  for (const csv of [REAL.skusCsv, REAL.top50Csv, REAL.adaptorMapCsv, REAL.staffReviewCsv]) {
    assert.equal(csv.toLowerCase().includes('uniwiper'), false);
    assert.equal(csv.toLowerCase().includes('ezyfit'), false);
  }
  assert.equal(REAL.indexJson.toLowerCase().includes('uniwiper'), false);
});
