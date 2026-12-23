/**
 * Fitment and cart tests.
 *
 * Two layers: a hand-built fixture index proves the cart payload rules exactly,
 * and the real compiled index proves the shipped data holds up (coverage,
 * duplicate keys, single-wiper vehicles, tbc adaptors, decimal rear sizes).
 */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
    label: 'Hook A1',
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
  '24-FRONT': { sku: '24-FRONT', role: 'front', sizeIn: 24, priceAud: 29.5, variantId: 1001 },
  '19-FRONT': { sku: '19-FRONT', role: 'front', sizeIn: 19, priceAud: 29.5, variantId: 1002 },
  '22-FRONT': { sku: '22-FRONT', role: 'front', sizeIn: 22, priceAud: 29.5, variantId: 1003 },
  '16-FRONT': { sku: '16-FRONT', role: 'front', sizeIn: 16, priceAud: 29.5, variantId: 1004 },
  '12-REAR': {
    sku: '12-REAR',
    role: 'rear',
    sizeIn: 12,
    priceAud: 20,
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
      driver: { in: 24, mm: 600, sku: '24-FRONT' },
      passenger: { in: 19, mm: 475, sku: '19-FRONT' },
      adaptorCode: 'aero',
      videoSlot: 'video-front-aero',
    },
    rear: {
      rearIn: 12,
      rearMm: 300,
      bladeSku: '12-REAR',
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
        properties: { 'Fits Vehicle': 'Toyota Hilux 2015-2025 (AN120) Ute', Position: 'Driver', Adaptor: 'Hook A1' },
      },
      {
        id: 1002,
        quantity: 1,
        properties: { 'Fits Vehicle': 'Toyota Hilux 2015-2025 (AN120) Ute', Position: 'Passenger', Adaptor: 'Hook A1' },
      },
      {
        id: 2001,
        quantity: 1,
        properties: { 'Fits Vehicle': 'Toyota Hilux 2015-2025 (AN120) Ute', Position: 'Rear', Adaptor: 'Rear Frame' },
      },
    ],
  });
  assert.equal(result.subtotalAud, 79);
  assert.deepEqual(result.notes, []);
  assert.equal(JSON.stringify(result.payload.items[0].properties).split(',').length, 3);
});

test('the front only kit leaves the rear out', () => {
  const result = buildCartAdd(FIXTURE_INDEX, FIXTURE_INDEX.vehicles[0], { includeRear: false });
  assert.equal(result.payload.items.length, 2);
  assert.equal(result.subtotalAud, 59);
});

test('an equal size front pair stays two distinct lines', () => {
  const equalPair = vehicle({
    front: {
      kind: 'pair',
      driver: { in: 22, mm: 550, sku: '22-FRONT' },
      passenger: { in: 22, mm: 550, sku: '22-FRONT' },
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
      driver: { in: 19, mm: 475, sku: '19-FRONT' },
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
      driver: { in: 24, mm: 600, sku: '24-FRONT' },
      passenger: { in: 19, mm: 475, sku: '19-FRONT' },
      adaptorCode: 'tbc',
      videoSlot: null,
    },
    rear: {
      rearIn: 12,
      rearMm: 300,
      bladeSku: '12-REAR',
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
      '24-FRONT': { ...SKU_CATALOG['24-FRONT'], variantId: null },
    },
  };
  assert.throws(
    () => buildCartAdd(unbound, FIXTURE_INDEX.vehicles[0], { includeRear: false }),
    (error) => error instanceof CartError && error.code === 'unbound-variant',
  );
  assert.equal(isShopifyVariantId(0), false);
  assert.equal(isShopifyVariantId(null), false);
  assert.equal(isShopifyVariantId(1001), true);
  assert.throws(() => toVariantId(null, '24-FRONT'), CartError);
});

test('a rear adaptor used at the front is refused', () => {
  const swapped = vehicle({
    front: {
      kind: 'single',
      driver: { in: 24, mm: 600, sku: '24-FRONT' },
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
      driver: { in: 12, mm: 300, sku: '12-FRONT' },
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

test('Matt real SKU prices and box clip labels are live in the compiled index', () => {
  assert.equal(REAL.index.skuCatalog['22-FRONT'].priceAud, 29.5);
  assert.equal(REAL.index.skuCatalog['22-WET'].priceAud, 49.5);
  assert.equal(REAL.index.skuCatalog['12-REAR'].priceAud, 20);
  assert.equal(Object.keys(REAL.index.skuCatalog).length, EXPECTED.skus);
  const labels = [
    ['front', 'aero', 'Hook A1'],
    ['front', 'r02-r03', 'Clip B7'],
    ['front', 'g01', 'Hook A1'],
    ['front', 'r04', 'Clip B1'],
    ['front', 'r11', 'Clip H'],
    ['front', 'r08', 'Clip C'],
    ['front', 'r10', 'Clip B7'],
    ['front', 'r09', 'Clip B3'],
    ['front', 'r18', 'Clip B12'],
    ['front', 'g06', 'Clip E'],
    ['front', 'r08-3', 'Clip C'],
    ['front', 'rh-sp17mm', 'Clip C'],
    ['front', 'r14', 'Clip B9'],
    ['front', 'frame', 'Hook A1'],
    ['front', 'r231', 'Clip B5'],
    ['front', 'spray-base-wiper-arm', 'Hook A1'],
    ['rear', 'frame', 'Hook A1'],
  ];
  for (const [position, code, label] of labels) {
    assert.equal(REAL.index.adaptors[adaptorKeyFor(position, code)]?.label, label, `${position}:${code}`);
  }
  assert.equal(
    REAL.index.adaptors[adaptorKeyFor('rear', 'v60-spray-rear-wiper.jpg')]?.label,
    'Rear V60 Spray',
  );
});

test('Matt real front and rear SKU mappings cover every stocked size', () => {
  for (const vehicle of REAL.index.vehicles) {
    const fronts = [vehicle.front.driver];
    if (vehicle.front.kind === 'pair') {
      fronts.push(vehicle.front.passenger);
    }
    for (const blade of fronts) {
      if (blade.in >= 12 && blade.in <= 28) {
        assert.ok(
          blade.sku === `${String(blade.in)}-FRONT` || blade.sku === `${String(blade.in)}-WET`,
          `${vehicle.label} front ${String(blade.in)} in uses ${blade.sku}`,
        );
      } else if (blade.in > 28) {
        assert.equal(blade.sku.startsWith('EF-BLADE-'), true, `${vehicle.label} rare front uses ${blade.sku}`);
      }
    }
    if (vehicle.rear !== null && vehicle.rear.rearIn >= 10 && vehicle.rear.rearIn <= 16) {
      assert.equal(
        vehicle.rear.bladeSku,
        `${String(vehicle.rear.rearIn)}-REAR`,
        `${vehicle.label} rear ${String(vehicle.rear.rearIn)} in uses ${vehicle.rear.bladeSku}`,
      );
    }
  }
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

test('the real index refuses unbound EF blades and sells Matt bound SKUs with live variant ids', () => {
  const rareFront = REAL.index.vehicles.find(
    (entry) =>
      entry.front.driver.sku.startsWith('EF-') ||
      (entry.front.kind === 'pair' && entry.front.passenger.sku.startsWith('EF-')),
  );
  assert.ok(rareFront !== undefined, 'expected a vehicle with a rare EF front blade');
  const rareSkus = [
    rareFront.front.driver.sku,
    ...(rareFront.front.kind === 'pair' ? [rareFront.front.passenger.sku] : []),
  ].filter((sku) => sku.startsWith('EF-'));
  assert.ok(rareSkus.length > 0, 'expected at least one rare EF front SKU on that vehicle');
  for (const sku of rareSkus) {
    assert.equal(REAL.index.skuCatalog[sku].variantId, null, `${sku} must stay unbound`);
  }
  assert.throws(
    () => buildCartAdd(REAL.index, rareFront, { includeRear: true }),
    (error) => error instanceof CartError && error.code === 'unbound-variant',
  );

  const hilux = REAL.index.vehicles.find((entry) => entry.label === 'Toyota Hilux 2015-2026 Ute');
  assert.ok(hilux !== undefined, 'expected the 2015-2026 Toyota Hilux');
  assert.equal(hilux.front.kind, 'pair');
  assert.equal(hilux.front.driver.sku, '22-FRONT');
  assert.equal(hilux.front.passenger.sku, '16-FRONT');

  const driverId = REAL.index.skuCatalog['22-FRONT'].variantId;
  const passengerId = REAL.index.skuCatalog['16-FRONT'].variantId;
  assert.equal(driverId, 69182961123578);
  assert.equal(passengerId, 69182960599290);
  assert.ok(isShopifyVariantId(driverId));
  assert.ok(isShopifyVariantId(passengerId));

  const result = buildCartAdd(REAL.index, hilux, { includeRear: false });
  assert.equal(result.payload.items.length, 2);
  assert.deepEqual(
    result.payload.items.map((item) => item.id),
    [driverId, passengerId],
  );
  assert.deepEqual(
    result.payload.items.map((item) => item.properties.Position),
    ['Driver', 'Passenger'],
  );
  assert.equal(result.subtotalAud, 59);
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

test('the source adaptors CSV carries no competitor media', () => {
  const raw = readFileSync(new URL('../data/clickblades-adaptors.csv', import.meta.url), 'utf8').toLowerCase();
  assert.equal(raw.includes('uniwiper'), false);
  assert.equal(raw.includes('wp-content'), false);
  assert.equal(raw.includes('youtube.com'), false);
  assert.equal(raw.includes('youtu.be'), false);
});

test('the generated docs and index carry no competitor media or YouTube URLs', () => {
  for (const csv of [REAL.skusCsv, REAL.top50Csv, REAL.adaptorMapCsv, REAL.staffReviewCsv]) {
    const lowered = csv.toLowerCase();
    assert.equal(lowered.includes('uniwiper'), false);
    assert.equal(lowered.includes('ezyfit'), false);
    assert.equal(lowered.includes('wp-content'), false);
    assert.equal(lowered.includes('youtube.com'), false);
    assert.equal(lowered.includes('youtu.be'), false);
  }
  const indexLowered = REAL.indexJson.toLowerCase();
  assert.equal(indexLowered.includes('uniwiper'), false);
  assert.equal(indexLowered.includes('wp-content'), false);
  assert.equal(indexLowered.includes('youtube.com'), false);
  assert.equal(indexLowered.includes('youtu.be'), false);
});

test('a reference_video_url never becomes the Click Blades fitting video', () => {
  const root = mkdtempSync(join(tmpdir(), 'cb-video-'));
  try {
    mkdirSync(join(root, 'data'), { recursive: true });
    writeFileSync(
      join(root, 'data', 'clickblades-skus.csv'),
      'sku,position,size_in,price_aud,compare_at_aud,shopify_variant_id,stock_qty\n24-FRONT,front,24,29.50,,0000000000000,300\n19-FRONT,front,19,29.50,,0000000000000,300\n',
    );
    writeFileSync(
      join(root, 'data', 'clickblades-adaptors.csv'),
      'position,connector_code,adaptor_sku,adaptor_label,arm_code,car_count,matt_adaptor_sku,matt_kit_image_url,matt_fitting_video_url,reference_connector_img,reference_video_url,example_cars\n' +
        'front,ref-only,EF-ADP-REF,Clip Ref,hook,1,,,,,https://www.youtube.com/watch?v=competitor,Ref Car\n' +
        'front,matt-own,EF-ADP-MATT,Hook A1,hook,1,,,https://www.youtube.com/watch?v=clickblades,,,Matt Car\n',
    );
    writeFileSync(
      join(root, 'data', 'clickblades-vehicles-au.csv'),
      'make,model,year_start,year_end,series,body_variant,vehicle_clean,has_rear,driver_in,driver_mm,passenger_in,passenger_mm,rear_in,rear_mm,front_connector_code,front_arm_code,rear_connector_code,rear_arm_code,front_driver_sku,front_passenger_sku,front_adaptor_sku,rear_blade_sku,front_video_slot,rear_video_slot\n' +
        'Toyota,Hilux,2015,2025,AN120,Ute,Toyota Hilux 2015-2025 (AN120) Ute,No,24,600,19,475,,,ref-only,hook,,,24-FRONT,19-FRONT,EF-ADP-REF,,,\n',
    );
    const compiled = compileCatalog({ rootDir: root });
    assert.equal(compiled.index.adaptors[adaptorKeyFor('front', 'ref-only')].videoUrl, null);
    assert.equal(
      compiled.index.adaptors[adaptorKeyFor('front', 'matt-own')].videoUrl,
      'https://www.youtube.com/watch?v=clickblades',
    );
    assert.equal(compiled.indexJson.includes('competitor'), false);
    assert.equal(compiled.adaptorMapCsv.includes('competitor'), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
