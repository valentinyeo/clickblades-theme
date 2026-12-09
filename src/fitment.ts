/**
 * Fitment lookup and index integrity.
 *
 * The browser talks to this module, never to raw CSV. Lookups are pure
 * functions over the compiled index so they can be tested in Node without a
 * store, and so the index can be proven sound before it ships.
 */

import type { BladeRole, FitmentIndex, VehicleFitment, VehicleIdentity } from './types.ts';

/** A failure in the fitment index or a lookup against it. */
export class FitmentIndexError extends Error {
  readonly code: 'invalid-index' | 'unknown-vehicle';
  readonly problems: readonly string[];

  constructor(code: 'invalid-index' | 'unknown-vehicle', problems: readonly string[]) {
    super(`${code}: ${problems.join('; ')}`);
    this.name = 'FitmentIndexError';
    this.code = code;
    this.problems = problems;
  }
}

/** A vehicle search. Every field is optional; missing fields do not filter. */
export interface VehicleQuery {
  readonly make?: string | null;
  readonly model?: string | null;
  readonly year?: number | null;
}

function normalise(value: string): string {
  return value.trim().toLowerCase();
}

/** Lowercase, hyphenated form used in ids and product handles. */
function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * The public id of a vehicle fitment, derived from its identity.
 * The compiler and the index codec share this so an id is never stored twice.
 */
export function vehicleId(identity: VehicleIdentity): string {
  return slugify(
    [
      identity.make,
      identity.model,
      String(identity.yearFrom),
      String(identity.yearTo),
      identity.series,
      identity.body,
    ].join(' '),
  );
}

function matches(value: string, needle: string | null | undefined): boolean {
  if (needle === null || needle === undefined || needle.trim() === '') {
    return true;
  }
  return normalise(value) === normalise(needle);
}

/**
 * The lookup key for an adaptor. Front and rear share several codes (aero,
 * frame, r04, rg, r02-r03), so a code alone is ambiguous.
 */
export function adaptorKeyFor(position: BladeRole, code: string): string {
  return `${position}:${code.trim()}`;
}

/** The product handle of a car kit page. Imported car products use this name. */
export function kitHandle(identity: VehicleIdentity): string {
  return slugify(
    [
      identity.make,
      identity.model,
      String(identity.yearFrom),
      String(identity.yearTo),
      identity.series,
      'wiper blades',
    ].join(' '),
  );
}

/** The unique key of a fitment row. Two vehicles may never share one. */
export function fitmentKey(vehicle: VehicleFitment): string {
  return [
    vehicle.make,
    vehicle.model,
    vehicle.series,
    vehicle.body,
    String(vehicle.yearFrom),
    String(vehicle.yearTo),
  ].join('|');
}

function compareVehicles(a: VehicleFitment, b: VehicleFitment): number {
  const byMake = a.make.localeCompare(b.make);
  if (byMake !== 0) {
    return byMake;
  }
  const byModel = a.model.localeCompare(b.model);
  if (byModel !== 0) {
    return byModel;
  }
  if (a.yearFrom !== b.yearFrom) {
    return a.yearFrom - b.yearFrom;
  }
  return a.label.localeCompare(b.label);
}

/** Find every fitment that matches a make, model and year. */
export function findVehicles(index: FitmentIndex, query: VehicleQuery): VehicleFitment[] {
  const year = query.year;
  return index.vehicles
    .filter((vehicle) => matches(vehicle.make, query.make))
    .filter((vehicle) => matches(vehicle.model, query.model))
    .filter((vehicle) => {
      if (year === undefined || year === null) {
        return true;
      }
      return year >= vehicle.yearFrom && year <= vehicle.yearTo;
    })
    .slice()
    .sort(compareVehicles);
}

/** Every make in the index, sorted. */
export function listMakes(index: FitmentIndex): string[] {
  return [...new Set(index.vehicles.map((vehicle) => vehicle.make))].sort((a, b) =>
    a.localeCompare(b),
  );
}

/** Every model for a make, sorted. */
export function listModels(index: FitmentIndex, make: string): string[] {
  return [
    ...new Set(
      index.vehicles
        .filter((vehicle) => matches(vehicle.make, make))
        .map((vehicle) => vehicle.model),
    ),
  ].sort((a, b) => a.localeCompare(b));
}

/** Every model year for a make and model, newest first. */
export function listYears(index: FitmentIndex, make: string, model: string): number[] {
  const years = new Set<number>();
  for (const vehicle of index.vehicles) {
    if (!matches(vehicle.make, make) || !matches(vehicle.model, model)) {
      continue;
    }
    for (let year = vehicle.yearFrom; year <= vehicle.yearTo; year += 1) {
      years.add(year);
    }
  }
  return [...years].sort((a, b) => b - a);
}

/** Look up one fitment by id and refuse an unknown id. */
export function resolveVehicle(index: FitmentIndex, id: string): VehicleFitment {
  const found = index.vehicles.find((vehicle) => vehicle.id === id);
  if (found === undefined) {
    throw new FitmentIndexError('unknown-vehicle', [`no vehicle fitment with id ${id}`]);
  }
  return found;
}

function isPositiveInt(value: number): boolean {
  return Number.isInteger(value) && value > 0;
}

/**
 * Prove the index is sound. Every problem is collected so one run reports the
 * whole list instead of the first failure. Call this before shipping the asset
 * and again in tests.
 */
export function indexProblems(index: FitmentIndex): string[] {
  const problems: string[] = [];

  if (index.version !== 1) {
    problems.push(`unsupported index version ${String(index.version)}`);
  }
  if (index.store === '') {
    problems.push('index has no store handle');
  }
  if (index.currency !== 'AUD') {
    problems.push(`currency must be AUD, found ${String(index.currency)}`);
  }
  if (index.vehicles.length === 0) {
    problems.push('index has no vehicles');
  }

  const ids = new Set<string>();
  const keys = new Set<string>();

  // Defensive: a hand-built index in a test may predate the field, but a
  // decoded asset must carry a sound list of published kit product handles.
  const kitProductHandles: readonly string[] = Array.isArray(index.kitProductHandles)
    ? index.kitProductHandles
    : [];
  const handles = new Set<string>();
  for (const handle of kitProductHandles) {
    if (handle.trim() === '') {
      problems.push('kitProductHandles holds an empty handle');
      continue;
    }
    if (handles.has(handle)) {
      problems.push(`duplicate kit product handle ${handle}`);
    }
    handles.add(handle);
  }

  const kitProductVehicleIds: readonly string[] = Array.isArray(index.kitProductVehicleIds)
    ? index.kitProductVehicleIds
    : [];
  const kitVehicleIds = new Set<string>();
  for (const id of kitProductVehicleIds) {
    if (id.trim() === '') {
      problems.push('kitProductVehicleIds holds an empty id');
      continue;
    }
    if (kitVehicleIds.has(id)) {
      problems.push(`duplicate kit product vehicle id ${id}`);
    }
    kitVehicleIds.add(id);
  }

  for (const vehicle of index.vehicles) {
    const where = vehicle.id === '' ? vehicle.label : vehicle.id;
    if (vehicle.id === '') {
      problems.push(`vehicle ${vehicle.label} has an empty id`);
    }
    if (ids.has(vehicle.id)) {
      problems.push(`duplicate vehicle id ${vehicle.id}`);
    }
    ids.add(vehicle.id);

    const key = fitmentKey(vehicle);
    if (keys.has(key)) {
      problems.push(`duplicate fitment key ${key}`);
    }
    keys.add(key);

    if (!isPositiveInt(vehicle.yearFrom) || !isPositiveInt(vehicle.yearTo)) {
      problems.push(`vehicle ${where} has a non positive year`);
    } else if (vehicle.yearFrom > vehicle.yearTo) {
      problems.push(`vehicle ${where} starts after it ends`);
    }
    if (vehicle.model === '' || vehicle.make === '') {
      problems.push(`vehicle ${where} is missing a make or model`);
    }
    if (vehicle.label === '') {
      problems.push(`vehicle ${where} has no display label`);
    }

    const { front } = vehicle;
    if (front.driver.sku === '') {
      problems.push(`vehicle ${where} has no driver blade`);
    }
    if (front.driver.in <= 0 || front.driver.mm <= 0) {
      problems.push(`vehicle ${where} has a driver blade with no size`);
    }
    if (!Object.hasOwn(index.skuCatalog, front.driver.sku)) {
      problems.push(`vehicle ${where} references unknown driver SKU ${front.driver.sku}`);
    }
    const frontAdaptorKey = adaptorKeyFor('front', front.adaptorCode);
    if (!Object.hasOwn(index.adaptors, frontAdaptorKey)) {
      problems.push(`vehicle ${where} references unknown front adaptor ${front.adaptorCode}`);
    } else if (index.adaptors[frontAdaptorKey]?.position !== 'front') {
      problems.push(`vehicle ${where} uses a non front adaptor at the front`);
    }

    if (front.kind === 'pair') {
      if (front.passenger.sku === '') {
        problems.push(`vehicle ${where} is a pair but has no passenger blade`);
      }
      if (front.passenger.in <= 0 || front.passenger.mm <= 0) {
        problems.push(`vehicle ${where} has a passenger blade with no size`);
      }
      if (!Object.hasOwn(index.skuCatalog, front.passenger.sku)) {
        problems.push(`vehicle ${where} references unknown passenger SKU ${front.passenger.sku}`);
      }
    }

    if (vehicle.rear !== null) {
      if (vehicle.rear.bladeSku === '') {
        problems.push(`vehicle ${where} has a rear fitment with no blade SKU`);
      } else if (!Object.hasOwn(index.skuCatalog, vehicle.rear.bladeSku)) {
        problems.push(`vehicle ${where} references unknown rear SKU ${vehicle.rear.bladeSku}`);
      }
      const rearAdaptorKey = adaptorKeyFor('rear', vehicle.rear.adaptorCode);
      if (!Object.hasOwn(index.adaptors, rearAdaptorKey)) {
        problems.push(`vehicle ${where} references unknown rear adaptor ${vehicle.rear.adaptorCode}`);
      } else if (index.adaptors[rearAdaptorKey]?.position !== 'rear') {
        problems.push(`vehicle ${where} uses a non rear adaptor at the rear`);
      }
      if (vehicle.rear.rearIn <= 0 || vehicle.rear.rearMm <= 0) {
        problems.push(`vehicle ${where} has a rear blade with no size`);
      }
    }
  }

  for (const id of kitVehicleIds) {
    if (!ids.has(id)) {
      problems.push(`kit product vehicle id ${id} names no vehicle in the index`);
    }
  }

  return problems;
}

/** Throw when the index has any problem at all. */
export function assertIndexIntegrity(index: FitmentIndex): void {
  const problems = indexProblems(index);
  if (problems.length > 0) {
    throw new FitmentIndexError('invalid-index', problems);
  }
}
