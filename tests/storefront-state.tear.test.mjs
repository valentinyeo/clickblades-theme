/**
 * Storefront state, checked as a model-based property with @anomaly/tear.
 *
 * A shopper walks three selects (make, model, year), switches between the three
 * kits and presses Add to cart. Hundreds of random sequences do the same thing
 * against the shipped `assets/cb-fitment-index.json`, and after every step the
 * screen model, the kit call and the cart payload must still agree with the car
 * that is selected.
 *
 * Why a property and not more examples: the fitment index has 2,505 cars and
 * 73 blade SKUs, and the bug that matters is a combination nobody thought to
 * write down. Example tests pin the famous cases; this walks the rest.
 *
 * Determinism. Every run uses the seed in `SEED`, so a red run is reproducible.
 * To replay one exact counterexample, copy the `tpbt1_...` token tear prints and
 * run it back exactly as that message says:
 *
 *   PBT_REPLAY=tpbt1_... node --test tests/storefront-state.tear.test.mjs
 *
 * Set `PBT_MAX_RUNS` to explore longer without touching this file.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { gen, property } from '@anomaly/tear/pbt';
import { propTest } from '@anomaly/tear/pbt/node';

import { buildCartAdd, buildRearAdd, CartError } from '../src/cart.ts';
import { decodeIndex } from '../src/codec.ts';
import { findVehicles, kitHandle, listMakes, listModels, listYears } from '../src/fitment.ts';
import { buildKitView, kitCall, kitFor } from '../src/kit.ts';

// ---------------------------------------------------------------------------
// The shipped index, not a fixture.
// ---------------------------------------------------------------------------

const SHIPPED = JSON.parse(
  readFileSync(new URL('../assets/cb-fitment-index.json', import.meta.url), 'utf8'),
);
const INDEX = decodeIndex(SHIPPED);
const VEHICLES = INDEX.vehicles;
const MAKES = listMakes(INDEX);
const MODELS = new Map(MAKES.map((make) => [make, listModels(INDEX, make)]));

/** Every model year the year picker offers, memoised per make and model. */
const YEARS = new Map();
function yearsFor(make, model) {
  const key = `${make}|${model}`;
  const cached = YEARS.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const years = listYears(INDEX, make, model);
  YEARS.set(key, years);
  return years;
}

const KIT_KEYS = ['front', 'front-rear', 'rear'];

function round(value) {
  return Math.round(value * 100) / 100;
}

/** True when the SKU has a real positive Shopify variant id in the shipped index. */
function isBoundSku(sku) {
  const variantId = INDEX.skuCatalog[sku]?.variantId;
  return typeof variantId === 'number' && variantId > 0;
}

/** The front blades a car ships, Driver then Passenger when it has a pair. */
function frontSkus(vehicle) {
  return [
    vehicle.front.driver.sku,
    ...(vehicle.front.kind === 'pair' ? [vehicle.front.passenger.sku] : []),
  ];
}

/** The SKUs one cart add would bill for a car and kit shape. */
function includedSkus(vehicle, includeRear) {
  return [
    ...frontSkus(vehicle),
    ...(includeRear && vehicle.rear !== null ? [vehicle.rear.bladeSku] : []),
  ];
}

/** The physical blades a kit key ships: front, all of them, or rear only. */
function linesForKit(view, kitKey) {
  if (kitKey === 'front') {
    return view.lines.filter((line) => line.role === 'front');
  }
  if (kitKey === 'rear') {
    return view.lines.filter((line) => line.role === 'rear');
  }
  return view.lines;
}

/** The card, the kit call and the chooser, all read for one car. */
function verifyView(index, vehicle, kitKey, where) {
  const view = buildKitView(index, vehicle);
  const tag = `${where} ${vehicle.label} (${vehicle.id})`;

  const expectedPositions = [
    'Driver',
    ...(vehicle.front.kind === 'pair' ? ['Passenger'] : []),
    ...(vehicle.rear === null ? [] : ['Rear']),
  ];
  assert.deepEqual(
    view.lines.map((line) => line.position),
    expectedPositions,
    `${tag}: the card draws one row per physical blade`,
  );

  // Driver, passenger and rear sizes come from the selected car, never from a
  // neighbouring trim.
  const driver = view.lines[0];
  assert.equal(driver.sku, vehicle.front.driver.sku, `${tag}: driver SKU follows the car`);
  assert.equal(driver.sizeIn, vehicle.front.driver.in, `${tag}: driver size follows the car`);
  assert.equal(driver.mm, vehicle.front.driver.mm, `${tag}: driver millimetres follow the car`);
  if (vehicle.front.kind === 'pair') {
    const passenger = view.lines[1];
    assert.equal(passenger.sku, vehicle.front.passenger.sku, `${tag}: passenger SKU follows the car`);
    assert.equal(passenger.sizeIn, vehicle.front.passenger.in, `${tag}: passenger size follows the car`);
    assert.equal(passenger.mm, vehicle.front.passenger.mm, `${tag}: passenger millimetres follow the car`);
  }
  if (vehicle.rear !== null) {
    const rear = view.lines.at(-1);
    assert.equal(rear.position, 'Rear', `${tag}: the last row is the rear blade`);
    assert.equal(rear.sku, vehicle.rear.bladeSku, `${tag}: rear SKU follows the car`);
    assert.equal(rear.sizeIn, vehicle.rear.rearIn, `${tag}: rear size follows the car`);
    assert.equal(rear.mm, vehicle.rear.rearMm, `${tag}: rear millimetres follow the car`);
  }

  // The catalogue entry behind each row describes the same physical blade.
  for (const line of view.lines) {
    const blade = index.skuCatalog[line.sku];
    assert.ok(blade !== undefined, `${tag}: SKU ${line.sku} is missing from the catalogue`);
    assert.equal(blade.role, line.role, `${tag}: ${line.sku} mounts at ${line.role}`);
    assert.equal(blade.sizeIn, line.sizeIn, `${tag}: ${line.sku} is ${String(line.sizeIn)} in`);
    assert.equal(blade.priceAud, line.priceAud, `${tag}: ${line.sku} price matches the catalogue`);
  }

  // Front is always on offer; Front + Rear exists only with a rear wiper, and
  // Rear Only is never offered.
  const expectedKitKeys = vehicle.rear === null ? ['front'] : ['front', 'front-rear'];
  assert.deepEqual(
    view.kits.map((kit) => kit.key),
    expectedKitKeys,
    `${tag}: ${String(expectedKitKeys.length)} kit(s) on offer`,
  );
  for (const kit of view.kits) {
    const lines = linesForKit(view, kit.key);
    assert.deepEqual(kit.skus, lines.map((line) => line.sku), `${tag}: the ${kit.key} kit ships those blades`);
    assert.equal(kit.lineCount, lines.length, `${tag}: the ${kit.key} kit counts its blades`);
    assert.equal(
      kit.aud,
      round(lines.reduce((total, line) => total + line.priceAud, 0)),
      `${tag}: the ${kit.key} kit price is the sum of its blades`,
    );
  }

  // The chooser falls back to the front kit when the car or style lacks a rear option.
  const chosen = kitFor(view, kitKey);
  const expectedChosen = kitKey === 'front-rear' && vehicle.rear !== null ? kitKey : 'front';
  assert.equal(chosen.key, expectedChosen, `${tag}: picking ${kitKey} on this car selects ${expectedChosen}`);

  // `bound` is the truth about every blade in the box, not a flag set by hand.
  assert.equal(
    view.bound,
    view.lines.every((line) => {
      const variantId = index.skuCatalog[line.sku]?.variantId;
      return typeof variantId === 'number' && variantId > 0;
    }),
    `${tag}: bound matches the variant ids the cart would send`,
  );

  // The honest next step: a /products/ link only for the exact curated trim.
  const call = kitCall(index, view);
  if (view.bound) {
    assert.equal(call, null, `${tag}: a bound car needs no fallback call`);
  } else {
    assert.ok(call !== null, `${tag}: an unbound car always gets a next step`);
    const curated = index.kitProductVehicleIds.includes(vehicle.id);
    assert.equal(
      call.kind,
      curated ? 'kit-page' : 'request',
      `${tag}: ${curated ? 'a curated trim opens its kit page' : 'a non-curated trim asks our team'}`,
    );
    if (curated) {
      assert.equal(call.href, `/products/${kitHandle(vehicle)}`, `${tag}: the kit page is this trim's handle`);
    } else {
      assert.equal(
        call.href.includes('/products/'),
        false,
        `${tag}: a non-curated trim must never link a kit product`,
      );
    }
  }
  return view;
}

/** A car with an unbound EF-* blade refuses any kit that would bill that SKU. */
function verifyUnboundCart(vehicle, where) {
  const tag = `${where} ${vehicle.label}`;
  assert.equal(buildKitView(INDEX, vehicle).bound, false, `${tag}: the shipped view is unbound`);

  // The full kit includes every physical blade, so an unbound blade anywhere
  // in the box must stop checkout instead of inventing a variant id.
  assert.throws(
    () => buildCartAdd(INDEX, vehicle, { includeRear: true }),
    (error) => error instanceof CartError && error.code === 'unbound-variant',
    `${tag}: an unbound blade refuses the full kit`,
  );

  const fronts = frontSkus(vehicle);
  if (fronts.some((sku) => !isBoundSku(sku))) {
    assert.throws(
      () => buildCartAdd(INDEX, vehicle, { includeRear: false }),
      (error) => error instanceof CartError && error.code === 'unbound-variant',
      `${tag}: an unbound front blade refuses the front-only kit`,
    );
  } else {
    const result = buildCartAdd(INDEX, vehicle, { includeRear: false });
    assert.deepEqual(
      result.payload.items.map((item) => item.id),
      fronts.map((sku) => INDEX.skuCatalog[sku].variantId),
      `${tag}: a bound front kit uses only its real variant ids`,
    );
    assert.ok(
      result.payload.items.every((item) => Number.isInteger(item.id) && item.id > 0),
      `${tag}: a bound front kit never invents an id`,
    );
    assert.equal(
      result.subtotalAud,
      round(fronts.reduce((total, sku) => total + INDEX.skuCatalog[sku].priceAud, 0)),
      `${tag}: the front-only subtotal matches the blades that ship`,
    );
  }

  if (vehicle.rear === null) {
    assert.throws(
      () => buildRearAdd(INDEX, vehicle),
      (error) => error instanceof CartError && error.code === 'no-front-fitment',
      `${tag}: a car with no rear wiper has no rear blade to add`,
    );
    return;
  }

  const rearSku = vehicle.rear.bladeSku;
  if (!isBoundSku(rearSku)) {
    assert.throws(
      () => buildRearAdd(INDEX, vehicle),
      (error) => error instanceof CartError && error.code === 'unbound-variant',
      `${tag}: an unbound rear blade refuses the rear-only add`,
    );
    return;
  }

  const rear = buildRearAdd(INDEX, vehicle);
  assert.equal(rear.payload.items.length, 1, `${tag}: a rear-only add is one blade`);
  assert.equal(
    rear.payload.items[0].id,
    INDEX.skuCatalog[rearSku].variantId,
    `${tag}: the rear-only add uses the real rear variant`,
  );
  assert.equal(rear.payload.items[0].quantity, 1, `${tag}: one rear blade, not two`);
  assert.equal(
    rear.subtotalAud,
    INDEX.skuCatalog[rearSku].priceAud,
    `${tag}: the rear-only subtotal matches the rear blade`,
  );
}

/** On a bound car every cart line carries the real Shopify variant id and price. */
function verifyBoundCart(vehicle, kitKey, where) {
  const tag = `${where} ${vehicle.label}`;
  assert.equal(buildKitView(INDEX, vehicle).bound, true, `${tag}: the shipped view is bound`);

  const includeRear = kitKey === 'front-rear';
  const result = buildCartAdd(INDEX, vehicle, { includeRear });
  const expectedSkus = includedSkus(vehicle, includeRear);
  assert.equal(
    result.payload.items.length,
    expectedSkus.length,
    `${tag}: one cart line per physical blade for the ${kitKey} kit`,
  );
  assert.deepEqual(
    result.payload.items.map((item) => item.id),
    expectedSkus.map((sku) => INDEX.skuCatalog[sku].variantId),
    `${tag}: each line carries the real Shopify variant id for its blade`,
  );
  for (const [at, item] of result.payload.items.entries()) {
    const sku = expectedSkus[at];
    assert.equal(
      item.id,
      INDEX.skuCatalog[sku].variantId,
      `${tag}:${sku}: the line id is the live variant id`,
    );
    assert.ok(
      Number.isInteger(item.id) && item.id > 0,
      `${tag}:${sku}: the cart line id is a real variant id`,
    );
    assert.equal(item.quantity, 1, `${tag}:${sku}: a blade is never sold as a quantity above one`);
    assert.equal(item.properties['Fits Vehicle'], vehicle.label, `${tag}:${sku}: the line names the car`);
  }
  assert.deepEqual(
    result.payload.items.map((item) => item.properties.Position),
    [
      'Driver',
      ...(vehicle.front.kind === 'pair' ? ['Passenger'] : []),
      ...(includeRear && vehicle.rear !== null ? ['Rear'] : []),
    ],
    `${tag}: the positions match the blades that ship`,
  );
  assert.equal(
    result.subtotalAud,
    round(expectedSkus.reduce((total, sku) => total + INDEX.skuCatalog[sku].priceAud, 0)),
    `${tag}: the subtotal is the sum of the blades that ship`,
  );

  if (vehicle.rear === null) {
    assert.throws(
      () => buildRearAdd(INDEX, vehicle),
      (error) => error instanceof CartError && error.code === 'no-front-fitment',
      `${tag}: a car with no rear wiper has no rear blade to add`,
    );
    return;
  }
  const rear = buildRearAdd(INDEX, vehicle);
  assert.equal(rear.payload.items.length, 1, `${tag}: a rear-only add is one blade`);
  assert.equal(
    rear.payload.items[0].id,
    INDEX.skuCatalog[vehicle.rear.bladeSku].variantId,
    `${tag}: the rear SKU ships its live variant id`,
  );
  assert.equal(rear.payload.items[0].properties.Position, 'Rear', `${tag}: the rear line says Rear`);
  assert.equal(rear.payload.items[0].quantity, 1, `${tag}: one rear blade, not two`);
  assert.equal(
    rear.subtotalAud,
    INDEX.skuCatalog[vehicle.rear.bladeSku].priceAud,
    `${tag}: the rear-only price is the rear blade price`,
  );
}

/** The year picker only offers years a fitment really covers. */
function verifyYearPath(make, model, year, where) {
  const tag = `${where} ${make} ${model} ${String(year)}`;
  const matches = findVehicles(INDEX, { make, model, year });
  assert.ok(matches.length >= 1, `${tag}: the year picker offers a year with a fitment`);
  for (const vehicle of matches) {
    assert.equal(vehicle.make, make, `${tag}: the match carries the picked make`);
    assert.equal(vehicle.model, model, `${tag}: the match carries the picked model`);
    assert.ok(
      year >= vehicle.yearFrom && year <= vehicle.yearTo,
      `${tag}: the picked year falls inside ${String(vehicle.yearFrom)}-${String(vehicle.yearTo)}`,
    );
  }
}

// ---------------------------------------------------------------------------
// The model: three selects, a kit chooser and Add to cart.
// ---------------------------------------------------------------------------

/**
 * One shopper command. The make, model and year commands carry a raw index that
 * is folded into the list the picker really shows, the way a finger on a select
 * can only land on an option that exists.
 */
const STEP = gen.oneOf(
  gen.tuple(gen.constant('make'), gen.int(0, 500)),
  gen.tuple(gen.constant('model'), gen.int(0, 500)),
  gen.tuple(gen.constant('year'), gen.int(0, 200)),
  gen.tuple(gen.constant('kit'), gen.constantFrom(...KIT_KEYS)),
  gen.tuple(gen.constant('add')),
  gen.tuple(gen.constant('rear-add')),
);

/**
 * One visit: the car the shopper starts from (any of the 2,505), the year they
 * land on, then up to a dozen commands on top, including kit switches and adds.
 */
const VISIT = gen.tuple(
  gen.int(0, VEHICLES.length - 1),
  gen.int(0, 200),
  gen.array(STEP, { minLength: 1, maxLength: 12 }),
);

function runVisit(startAt, yearAt, steps) {
  const state = { make: null, model: null, year: null, kit: 'front' };
  let verifiedViews = 0;

  const selectedVehicle = () => {
    if (state.make === null || state.model === null || state.year === null) {
      return null;
    }
    return findVehicles(INDEX, { make: state.make, model: state.model, year: state.year })[0] ?? null;
  };
  const selectMake = (make) => {
    assert.ok(MAKES.includes(make), `make ${make} is not offered by the picker`);
    state.make = make;
    state.model = null;
    state.year = null;
  };
  const selectModel = (make, model) => {
    const models = MODELS.get(make) ?? [];
    assert.ok(models.includes(model), `model ${make} ${model} is not offered by the picker`);
    state.model = model;
    state.year = null;
  };
  const selectYear = (make, model, year) => {
    const years = yearsFor(make, model);
    assert.ok(years.includes(year), `year ${String(year)} is not offered for ${make} ${model}`);
    state.year = year;
    verifyYearPath(make, model, year, 'visit');
  };
  const checkSelected = (where) => {
    const vehicle = selectedVehicle();
    if (vehicle === null) {
      return null;
    }
    verifyView(INDEX, vehicle, state.kit, where);
    verifiedViews += 1;
    return vehicle;
  };

  // The shopper's real path: make, then model, then year.
  const start = VEHICLES[startAt % VEHICLES.length];
  selectMake(start.make);
  selectModel(start.make, start.model);
  const startYears = yearsFor(start.make, start.model);
  selectYear(start.make, start.model, startYears[yearAt % startYears.length]);
  checkSelected('visit');

  for (const [op, value] of steps) {
    if (op === 'make') {
      selectMake(MAKES[value % MAKES.length]);
    } else if (op === 'model') {
      // A model select is empty until a make is picked, so the command waits.
      if (state.make !== null) {
        const models = MODELS.get(state.make);
        selectModel(state.make, models[value % models.length]);
      }
    } else if (op === 'year') {
      if (state.model !== null) {
        const years = yearsFor(state.make, state.model);
        selectYear(state.make, state.model, years[value % years.length]);
      }
    } else if (op === 'kit') {
      state.kit = value;
    } else if (op === 'add') {
      const vehicle = checkSelected('add');
      if (vehicle !== null) {
        if (buildKitView(INDEX, vehicle).bound) {
          verifyBoundCart(vehicle, state.kit, 'add');
        } else {
          verifyUnboundCart(vehicle, 'add');
        }
      }
    } else if (op === 'rear-add') {
      const vehicle = checkSelected('rear-add');
      if (vehicle !== null) {
        if (buildKitView(INDEX, vehicle).bound) {
          verifyBoundCart(vehicle, 'front-rear', 'rear-add');
        } else {
          verifyUnboundCart(vehicle, 'rear-add');
        }
      }
    }
    // Every command that leaves a full car selected must leave the screen honest.
    checkSelected(op);
  }

  // A visit that never reached a full car selection proves nothing; tear counts
  // it as a valid run all the same, so the seed must mostly land on real cars.
  if (verifiedViews === 0) {
    assert.fail('the visit never produced a selected car');
  }
}

// ---------------------------------------------------------------------------
// The shipped artefact the property walks.
// ---------------------------------------------------------------------------

test('the shipped index binds Matt 41 live SKUs and leaves the 32 rare EF-* SKUs unbound', () => {
  assert.equal(VEHICLES.length, 2505);
  assert.equal(MAKES.length, 82);
  const entries = Object.entries(INDEX.skuCatalog);
  assert.equal(entries.length, 73);
  const bound = entries.filter(
    ([, blade]) => typeof blade.variantId === 'number' && blade.variantId > 0,
  );
  const unbound = entries.filter(([, blade]) => blade.variantId === null);
  assert.equal(bound.length, 41);
  assert.equal(unbound.length, 32);
  assert.equal(bound.filter(([sku]) => sku.endsWith('-FRONT')).length, 17);
  assert.equal(bound.filter(([sku]) => sku.endsWith('-WET')).length, 17);
  assert.equal(bound.filter(([sku]) => sku.endsWith('-REAR')).length, 7);
  assert.ok(bound.every(([, blade]) => Number.isInteger(blade.variantId) && blade.variantId > 0));
  assert.ok(unbound.every(([sku, blade]) => sku.startsWith('EF-') && blade.variantId === null));
});

test('a bound Hilux sells its live variants and an unbound EF car still refuses checkout', () => {
  const hilux = VEHICLES.find((vehicle) => vehicle.label === 'Toyota Hilux 2015-2026 Ute');
  assert.ok(hilux !== undefined, 'expected the 2015-2026 Toyota Hilux');
  assert.equal(buildKitView(INDEX, hilux).bound, true);
  verifyBoundCart(hilux, 'front', 'bound Hilux');

  const cx5 = VEHICLES.find((vehicle) => vehicle.label === 'Mazda CX-5 2017-2026 (KF)');
  assert.ok(cx5 !== undefined, 'expected the 2017-2026 Mazda CX-5');
  assert.equal(buildKitView(INDEX, cx5).bound, true);
  verifyBoundCart(cx5, 'front-rear', 'bound CX-5');

  const unboundFront = VEHICLES.find(
    (vehicle) =>
      buildKitView(INDEX, vehicle).bound === false && vehicle.front.driver.sku.startsWith('EF-'),
  );
  assert.ok(unboundFront !== undefined, 'expected a car with an unbound EF front blade');
  verifyUnboundCart(unboundFront, 'unbound EF front');

  const unboundRear = VEHICLES.find(
    (vehicle) =>
      buildKitView(INDEX, vehicle).bound === false &&
      vehicle.rear !== null &&
      vehicle.rear.bladeSku.startsWith('EF-') &&
      vehicle.front.driver.sku.endsWith('-FRONT') &&
      (vehicle.front.kind === 'single' || vehicle.front.passenger.sku.endsWith('-FRONT')),
  );
  assert.ok(unboundRear !== undefined, 'expected a car with bound fronts and an unbound EF rear');
  verifyUnboundCart(unboundRear, 'unbound EF rear');
});

const SEED = 20250611;
const MAX_RUNS = 250;

/**
 * A fixed seed keeps every CI run identical, so a red run is reproducible. A
 * failure prints its own `tpbt1_...` token and the exact command to replay it:
 * `PBT_REPLAY=tpbt1_... node --test tests/storefront-state.tear.test.mjs`. The
 * runner reads that variable itself, so replaying needs no change here.
 * `PBT_MAX_RUNS` explores longer without touching this file.
 */
const OPTIONS = { seed: SEED, maxRuns: MAX_RUNS };

propTest(
  'make, model, year, kit and add stay consistent for any visit',
  OPTIONS,
  property(VISIT, (visit) => runVisit(visit[0], visit[1], visit[2])),
);
