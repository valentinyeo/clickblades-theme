/**
 * Fitment index codec.
 *
 * The browser ships one JSON file with every vehicle in it, so the file is a
 * compact wire layout and this module is the only thing that knows it. The
 * in-memory model stays the readable `FitmentIndex` from types.ts; everything
 * that reads or writes the asset goes through `encodeIndex` / `decodeIndex`.
 *
 * Wire layout
 * -----------
 * Repeated strings live once in a dictionary (`makes`, `models`, `series`,
 * `bodies`, `videoSlots`, `skuKeys`, `adaptorKeys`) and each vehicle row stores
 * the dictionary position instead. A vehicle id and its display label are
 * derived, never stored twice. `kitProductHandles` is a flat list of the
 * product handles that have a kit page on the store, and
 * `kitProductVehicleIds` is the matching list of vehicle ids those kit
 * products were built for. Both are flat because neither is worth a
 * dictionary: the compiler derives them from one curated list.
 *
 * Every row is exactly ROW_WIDTH numbers and strings, in this order:
 *
 *   0  make        index into makes
 *   1  model       index into models
 *   2  series      index into series
 *   3  body        index into bodies
 *   4  yearFrom
 *   5  yearTo
 *   6  label       display text, the one string that is not derivable
 *   7  frontKind   0 single wiper, 1 pair
 *   8  driverIn
 *   9  driverMm
 *  10  driverSku   index into skuKeys
 *  11  frontAdaptor index into adaptorKeys, keyed front:<code>
 *  12  frontVideo  index into videoSlots, -1 for none
 *  13  passengerIn     0 when the front is a single wiper
 *  14  passengerMm     0 when the front is a single wiper
 *  15  passengerSku    index into skuKeys, 0 when the front is a single wiper
 *  16  rearIn          0 when the vehicle has no rear blade
 *  17  rearMm
 *  18  rearSku         index into skuKeys
 *  19  rearAdaptor     index into adaptorKeys, keyed rear:<code>, -1 for none
 *  20  rearVideo       index into videoSlots, -1 for none
 */

import { FitmentIndexError, vehicleId } from './fitment.ts';
import { isShopifyVariantId } from './types.ts';
import type {
  Adaptor,
  BladeRole,
  BladeSku,
  FitmentIndex,
  FrontFitment,
  RearFitment,
  VehicleFitment,
} from './types.ts';

/** Number of fields in one encoded vehicle row. */
export const ROW_WIDTH = 21;

/** Front layout flags inside a row. */
const KIND_SINGLE = 0;
const KIND_PAIR = 1;

/** Sentinel for "no video slot". */
const NO_SLOT = -1;

/** Sentinel for "no rear adaptor": a rear-less vehicle has none. */
const NO_ADAPTOR = -1;

/** The exact JSON document in assets/cb-fitment-index.json. */
export interface CompactIndexFile {
  readonly version: 1;
  readonly store: string;
  readonly currency: 'AUD';
  readonly sourceRows: number;
  readonly kitProductHandles: readonly string[];
  readonly kitProductVehicleIds: readonly string[];
  readonly makes: readonly string[];
  readonly models: readonly string[];
  readonly series: readonly string[];
  readonly bodies: readonly string[];
  readonly videoSlots: readonly string[];
  readonly skuKeys: readonly string[];
  readonly adaptorKeys: readonly string[];
  readonly skuCatalog: Readonly<Record<string, BladeSku>>;
  readonly adaptors: Readonly<Record<string, Adaptor>>;
  readonly vehicles: readonly (readonly (string | number)[])[];
}

function sortedStrings(values: Iterable<string>): string[] {
  return [...new Set(values)].sort();
}

function jsonLine(value: unknown): string {
  return JSON.stringify(value);
}

function writeDictionary(values: readonly string[], indent: string): string {
  if (values.length === 0) {
    return '[]';
  }
  const gap = `${indent}  `;
  return `[\n${values.map((value) => `${gap}${jsonLine(value)}`).join(',\n')}\n${indent}]`;
}

function writeRecord(entries: readonly (readonly [string, unknown])[], indent: string): string {
  if (entries.length === 0) {
    return '{}';
  }
  const gap = `${indent}  `;
  return `{\n${entries.map(([key, value]) => `${gap}${jsonLine(key)}: ${jsonLine(value)}`).join(',\n')}\n${indent}}`;
}

function adaptorKey(position: BladeRole, code: string): string {
  return `${position}:${code}`;
}

function positionOf(vehicle: VehicleFitment): {
  readonly frontCode: string;
  readonly rearCode: string | null;
} {
  return {
    frontCode: vehicle.front.adaptorCode,
    rearCode: vehicle.rear === null ? null : vehicle.rear.adaptorCode,
  };
}

/**
 * Serialise the model into the compact wire layout.
 *
 * Deterministic: dictionaries are sorted, records keep the compiler's order and
 * every vehicle is one line, so a regenerated file diffs by the rows that moved.
 */
export function encodeIndex(index: FitmentIndex): string {
  const makes = sortedStrings(index.vehicles.map((vehicle) => vehicle.make));
  const models = sortedStrings(index.vehicles.map((vehicle) => vehicle.model));
  const series = sortedStrings(index.vehicles.map((vehicle) => vehicle.series));
  const bodies = sortedStrings(index.vehicles.map((vehicle) => vehicle.body));
  const videoSlots = sortedStrings(
    index.vehicles.flatMap((vehicle) => {
      const { front } = vehicle;
      const slots: string[] = [];
      if (front.videoSlot !== null) {
        slots.push(front.videoSlot);
      }
      if (vehicle.rear !== null && vehicle.rear.videoSlot !== null) {
        slots.push(vehicle.rear.videoSlot);
      }
      return slots;
    }),
  );
  const skuKeys = Object.keys(index.skuCatalog);
  const adaptorKeys = Object.keys(index.adaptors);

  const makeAt = new Map(makes.map((value, position) => [value, position]));
  const modelAt = new Map(models.map((value, position) => [value, position]));
  const seriesAt = new Map(series.map((value, position) => [value, position]));
  const bodyAt = new Map(bodies.map((value, position) => [value, position]));
  const slotAt = new Map(videoSlots.map((value, position) => [value, position]));
  const skuAt = new Map(skuKeys.map((value, position) => [value, position]));
  const adaptorAt = new Map(adaptorKeys.map((value, position) => [value, position]));

  const lookup = (map: ReadonlyMap<string, number>, key: string, what: string): number => {
    const found = map.get(key);
    if (found === undefined) {
      throw new Error(`cannot encode ${what} ${key}: it is not in the dictionary`);
    }
    return found;
  };

  const rows = index.vehicles.map((vehicle) => {
    const { front, rear } = vehicle;
    const { frontCode, rearCode } = positionOf(vehicle);
    const passenger = front.kind === 'pair' ? front.passenger : null;
    return [
      lookup(makeAt, vehicle.make, 'make'),
      lookup(modelAt, vehicle.model, 'model'),
      lookup(seriesAt, vehicle.series, 'series'),
      lookup(bodyAt, vehicle.body, 'body'),
      vehicle.yearFrom,
      vehicle.yearTo,
      vehicle.label,
      front.kind === 'pair' ? KIND_PAIR : KIND_SINGLE,
      front.driver.in,
      front.driver.mm,
      lookup(skuAt, front.driver.sku, 'SKU'),
      lookup(adaptorAt, adaptorKey('front', frontCode), 'front adaptor'),
      front.videoSlot === null ? NO_SLOT : lookup(slotAt, front.videoSlot, 'video slot'),
      passenger === null ? 0 : passenger.in,
      passenger === null ? 0 : passenger.mm,
      passenger === null ? 0 : lookup(skuAt, passenger.sku, 'SKU'),
      rear === null ? 0 : rear.rearIn,
      rear === null ? 0 : rear.rearMm,
      rear === null ? 0 : lookup(skuAt, rear.bladeSku, 'SKU'),
      rear === null || rearCode === null
        ? NO_ADAPTOR
        : lookup(adaptorAt, adaptorKey('rear', rearCode), 'rear adaptor'),
      rear === null || rear.videoSlot === null ? NO_SLOT : lookup(slotAt, rear.videoSlot, 'video slot'),
    ];
  });

  const head = [
    ['version', index.version],
    ['store', index.store],
    ['currency', index.currency],
    ['sourceRows', index.sourceRows],
  ]
    .map(([key, value]) => `  ${jsonLine(key)}: ${jsonLine(value)}`)
    .join(',\n');

  const body = rows.map((row) => `    ${jsonLine(row)}`).join(',\n');

  return `{
${head},
  "kitProductHandles": ${writeDictionary(index.kitProductHandles, '  ')},
  "kitProductVehicleIds": ${writeDictionary(index.kitProductVehicleIds, '  ')},
  "makes": ${writeDictionary(makes, '  ')},
  "models": ${writeDictionary(models, '  ')},
  "series": ${writeDictionary(series, '  ')},
  "bodies": ${writeDictionary(bodies, '  ')},
  "videoSlots": ${writeDictionary(videoSlots, '  ')},
  "skuKeys": ${writeDictionary(skuKeys, '  ')},
  "adaptorKeys": ${writeDictionary(adaptorKeys, '  ')},
  "skuCatalog": ${writeRecord(Object.entries(index.skuCatalog), '  ')},
  "adaptors": ${writeRecord(Object.entries(index.adaptors), '  ')},
  "vehicles": [
${body}
  ]
}
`;
}

// ---------------------------------------------------------------------------
// Decoding
// ---------------------------------------------------------------------------

function readObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new FitmentIndexError('invalid-index', ['fitment index is not a JSON object']);
  }
  return value as Record<string, unknown>;
}

function readArray(source: Record<string, unknown>, key: string, problems: string[]): readonly unknown[] {
  const value = source[key];
  if (!Array.isArray(value)) {
    problems.push(`"${key}" must be an array`);
    return [];
  }
  return value;
}

function readStringArray(source: Record<string, unknown>, key: string, problems: string[]): string[] {
  const values = readArray(source, key, problems);
  const out: string[] = [];
  for (const value of values) {
    if (typeof value !== 'string') {
      problems.push(`"${key}" holds a value that is not a string`);
      return out;
    }
    out.push(value);
  }
  return out;
}

function readNumber(value: unknown, where: string, problems: string[]): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    problems.push(`${where} is not a number`);
    return 0;
  }
  return value;
}

function readString(value: unknown, where: string, problems: string[]): string {
  if (typeof value !== 'string') {
    problems.push(`${where} is not a string`);
    return '';
  }
  return value;
}

function readCell(value: unknown, where: string, problems: string[]): string | number {
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  problems.push(`${where} is neither a string nor a finite number`);
  return 0;
}

function readDict(
  dictionary: readonly string[],
  value: unknown,
  where: string,
  problems: string[],
): string {
  const index = readNumber(value, where, problems);
  const found = dictionary[index];
  if (found === undefined) {
    problems.push(`${where} points at dictionary index ${String(index)}, which does not exist`);
    return '';
  }
  return found;
}

/** Resolve an adaptor reference to its connector code, refusing a dangling key. */
function readAdaptorAt(
  adaptors: Readonly<Record<string, Adaptor>>,
  adaptorKeys: readonly string[],
  value: unknown,
  where: string,
  problems: string[],
): string {
  if (typeof value === 'number' && value === NO_ADAPTOR) {
    return '';
  }
  const key = readDict(adaptorKeys, value, where, problems);
  const adaptor = adaptors[key];
  if (adaptor === undefined) {
    if (key !== '') {
      problems.push(`${where} references unknown adaptor ${key}`);
    }
    return '';
  }
  return adaptor.code;
}

/** Resolve a video slot reference, where -1 means the vehicle has no slot. */
function readSlot(
  videoSlots: readonly string[],
  value: unknown,
  where: string,
  problems: string[],
): string | null {
  const index = readNumber(value, where, problems);
  if (index === NO_SLOT) {
    return null;
  }
  const found = videoSlots[index];
  if (found === undefined) {
    problems.push(`${where} points at video slot ${String(index)}, which does not exist`);
    return null;
  }
  return found;
}

function readBladeSku(entry: unknown, key: string, problems: string[]): BladeSku | null {
  const source = readObject(entry);
  const role = source['role'];
  const priceAud = source['priceAud'];
  const variantId = source['variantId'];
  if (role !== 'front' && role !== 'rear') {
    problems.push(`sku ${key} has an invalid role`);
    return null;
  }
  if (typeof priceAud !== 'number' || !Number.isFinite(priceAud)) {
    problems.push(`sku ${key} has no price`);
    return null;
  }
  if (variantId !== null && !isShopifyVariantId(variantId)) {
    problems.push(`sku ${key} has an invalid variant id`);
    return null;
  }
  return {
    sku: readString(source['sku'], `sku ${key} name`, problems),
    role,
    sizeIn: readNumber(source['sizeIn'], `sku ${key} size`, problems),
    priceAud,
    variantId: variantId === null ? null : variantId,
  };
}

function readAdaptor(entry: unknown, key: string, problems: string[]): Adaptor | null {
  const source = readObject(entry);
  const role = source['position'];
  if (role !== 'front' && role !== 'rear') {
    problems.push(`adaptor ${key} has an invalid position`);
    return null;
  }
  const optionalString = (name: string): string | null => {
    const value = source[name];
    if (value === null || value === undefined) {
      return null;
    }
    if (typeof value !== 'string') {
      problems.push(`adaptor ${key} ${name} is not a string`);
      return null;
    }
    return value === '' ? null : value;
  };
  return {
    code: readString(source['code'], `adaptor ${key} code`, problems),
    sku: readString(source['sku'], `adaptor ${key} sku`, problems),
    label: readString(source['label'], `adaptor ${key} label`, problems),
    position: role,
    arm: readString(source['arm'], `adaptor ${key} arm`, problems),
    needsStaffCheck: source['needsStaffCheck'] === true,
    kitImageUrl: optionalString('kitImageUrl'),
    videoUrl: optionalString('videoUrl'),
  };
}

function buildFront(
  row: readonly (string | number)[],
  dictionaries: { readonly skuKeys: readonly string[]; readonly adaptorKeys: readonly string[] },
  adaptorCode: string,
  videoSlot: string | null,
  where: string,
  problems: string[],
): FrontFitment {
  const driver = {
    in: readNumber(row[8], `${where} driverIn`, problems),
    mm: readNumber(row[9], `${where} driverMm`, problems),
    sku: readDict(dictionaries.skuKeys, row[10], `${where} driverSku`, problems),
  };
  if (row[7] === KIND_PAIR) {
    return {
      kind: 'pair',
      driver,
      passenger: {
        in: readNumber(row[13], `${where} passengerIn`, problems),
        mm: readNumber(row[14], `${where} passengerMm`, problems),
        sku: readDict(dictionaries.skuKeys, row[15], `${where} passengerSku`, problems),
      },
      adaptorCode,
      videoSlot,
    };
  }
  return { kind: 'single', driver, adaptorCode, videoSlot };
}

function buildRear(
  row: readonly (string | number)[],
  dictionaries: { readonly skuKeys: readonly string[] },
  adaptorCode: string,
  videoSlot: string | null,
  where: string,
  problems: string[],
): RearFitment | null {
  const rearIn = readNumber(row[16], `${where} rearIn`, problems);
  if (rearIn === 0) {
    return null;
  }
  return {
    rearIn,
    rearMm: readNumber(row[17], `${where} rearMm`, problems),
    bladeSku: readDict(dictionaries.skuKeys, row[18], `${where} rearSku`, problems),
    adaptorCode,
    videoSlot,
  };
}

/**
 * Parse the shipped asset into the typed model.
 *
 * Every field is checked at this boundary, so nothing downstream ever has to
 * defend against a half-written or stale JSON file. Problems are collected so
 * one run reports all of them.
 */
export function decodeIndex(raw: unknown): FitmentIndex {
  const source = readObject(raw);
  const problems: string[] = [];

  if (source['version'] !== 1) {
    problems.push('unsupported fitment index version');
  }
  const store = readString(source['store'], 'store', problems);
  if (source['currency'] !== 'AUD') {
    problems.push('currency must be AUD');
  }
  const sourceRows = readNumber(source['sourceRows'], 'sourceRows', problems);
  const kitProductHandles = readStringArray(source, 'kitProductHandles', problems);
  const kitProductVehicleIds = readStringArray(source, 'kitProductVehicleIds', problems);

  const makes = readStringArray(source, 'makes', problems);
  const models = readStringArray(source, 'models', problems);
  const series = readStringArray(source, 'series', problems);
  const bodies = readStringArray(source, 'bodies', problems);
  const videoSlots = readStringArray(source, 'videoSlots', problems);
  const skuKeys = readStringArray(source, 'skuKeys', problems);
  const adaptorKeys = readStringArray(source, 'adaptorKeys', problems);
  const dictionaries = { skuKeys, adaptorKeys };

  const skuSource = readObject(source['skuCatalog']);
  const skuCatalog: Record<string, BladeSku> = {};
  for (const [key, entry] of Object.entries(skuSource)) {
    const blade = readBladeSku(entry, key, problems);
    if (blade !== null) {
      skuCatalog[key] = blade;
    }
  }

  const adaptorSource = readObject(source['adaptors']);
  const adaptors: Record<string, Adaptor> = {};
  for (const [key, entry] of Object.entries(adaptorSource)) {
    const adaptor = readAdaptor(entry, key, problems);
    if (adaptor !== null) {
      adaptors[key] = adaptor;
    }
  }

  const vehicles: VehicleFitment[] = [];
  const rows = readArray(source, 'vehicles', problems);
  rows.forEach((rawRow, index) => {
    const where = `vehicle row ${String(index + 1)}`;
    if (!Array.isArray(rawRow)) {
      problems.push(`${where} is not an array`);
      return;
    }
    if (rawRow.length !== ROW_WIDTH) {
      problems.push(`${where} has ${String(rawRow.length)} fields, expected ${String(ROW_WIDTH)}`);
      return;
    }
    const row = rawRow.map((cell) => readCell(cell, `${where} field`, problems));
    const make = readDict(makes, row[0], `${where} make`, problems);
    const model = readDict(models, row[1], `${where} model`, problems);
    const seriesName = readDict(series, row[2], `${where} series`, problems);
    const body = readDict(bodies, row[3], `${where} body`, problems);
    const yearFrom = readNumber(row[4], `${where} yearFrom`, problems);
    const yearTo = readNumber(row[5], `${where} yearTo`, problems);
    const label = readString(row[6], `${where} label`, problems);
    const frontAdaptor = readAdaptorAt(adaptors, adaptorKeys, row[11], `${where} frontAdaptor`, problems);
    const rearAdaptor = readAdaptorAt(adaptors, adaptorKeys, row[19], `${where} rearAdaptor`, problems);
    const frontVideo = readSlot(videoSlots, row[12], `${where} frontVideo`, problems);
    const rearVideo = readSlot(videoSlots, row[20], `${where} rearVideo`, problems);

    const identity = { make, model, series: seriesName, body, yearFrom, yearTo };

    vehicles.push({
      id: vehicleId(identity),
      ...identity,
      label,
      front: buildFront(row, dictionaries, frontAdaptor, frontVideo, where, problems),
      rear: buildRear(row, dictionaries, rearAdaptor, rearVideo, where, problems),
    });
  });

  if (problems.length > 0) {
    throw new FitmentIndexError('invalid-index', problems);
  }

  return {
    version: 1,
    store,
    currency: 'AUD',
    sourceRows,
    kitProductHandles,
    kitProductVehicleIds,
    skuCatalog,
    adaptors,
    vehicles,
  };
}
