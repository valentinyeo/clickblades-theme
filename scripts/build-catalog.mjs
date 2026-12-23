#!/usr/bin/env node
/**
 * Click Blades catalogue compiler.
 *
 * Source of truth: the three CSVs in data/. Outputs:
 *   assets/cb-fitment-index.json          the browser fitment index
 *   docs/clickblades-shopify-skus.csv     one product per physical blade SKU
 *   docs/clickblades-top50-cars.csv       vehicle kits for the 50 most popular cars
 *   docs/clickblades-matt-adaptor-map.csv adaptor table for the fitting team
 *   docs/clickblades-staff-review-sheet.csv every vehicle, staff checks first
 *
 * Every run is deterministic: no timestamps, stable ordering, stable keys.
 * `--build` writes the outputs, `--self-test` proves the invariants.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { encodeIndex } from '../src/codec.ts';
import { adaptorKeyFor, indexProblems, kitHandle, vehicleId } from '../src/fitment.ts';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(HERE, '..');

/** The store these files import into. */
export const STORE = 'click-blades-v0qnjz9h.myshopify.com';

/** Counts this compiler guarantees. A change here is a data decision, not a bug fix. */
export const EXPECTED = {
  sourceRows: 2506,
  vehicles: 2505,
  makes: 82,
  skus: 73,
  adaptors: 72,
  staffCheck: 25,
  topCars: 50,
};

/** Hard budget for the shipped fitment index, in bytes. */
export const MAX_INDEX_BYTES = 550 * 1024;

/** Adaptor code used when the arm is not pinned yet. */
export const STAFF_CHECK_CODE = 'tbc';

/**
 * Stock shipped with every generated product row. The dev store needs stock on
 * hand so a customer can add a blade and watch 100 become 99.
 */
export const INVENTORY_QTY = 100;

/** Google product category for every wiper blade product. */
const GOOGLE_CATEGORY =
  'Vehicles & Parts > Vehicle Parts & Accessories > Motor Vehicle Parts > Motor Vehicle Windshield Wipers';

/** The 50 most popular Australian cars we lead with, in display order. */
export const TOP_CARS = [
  ['Toyota', 'Hilux'],
  ['Ford', 'Ranger'],
  ['Toyota', 'RAV4'],
  ['Toyota', 'Corolla'],
  ['Mazda', 'CX-5'],
  ['Mitsubishi', 'Triton'],
  ['Isuzu', 'D-Max'],
  ['Nissan', 'Patrol'],
  ['Toyota', 'Land Cruiser Prado'],
  ['Subaru', 'Forester'],
  ['Kia', 'Sportage'],
  ['Hyundai', 'Tucson'],
  ['Hyundai', 'Kona'],
  ['Kia', 'Carnival'],
  ['BYD', 'Atto 3'],
  ['MG', 'ZS'],
  ['Tesla', 'Model Y'],
  ['Toyota', 'Camry'],
  ['Mazda', '3'],
  ['Hyundai', 'i30'],
  ['Kia', 'Cerato'],
  ['Mitsubishi', 'Outlander'],
  ['Nissan', 'X-Trail'],
  ['Honda', 'CR-V'],
  ['Toyota', 'Kluger'],
  ['Ford', 'Everest'],
  ['Toyota', 'Land Cruiser 300 Series'],
  ['Volkswagen', 'Golf'],
  ['Subaru', 'Outback'],
  ['Mazda', 'BT-50'],
  ['Nissan', 'Navara'],
  ['Toyota', 'HiAce'],
  ['Hyundai', 'Santa Fe'],
  ['Kia', 'Seltos'],
  ['MG', 'HS'],
  ['Haval', 'H6'],
  ['Mitsubishi', 'ASX'],
  ['Suzuki', 'Swift'],
  ['Kia', 'Picanto'],
  ['Mazda', '2'],
  ['Toyota', 'Yaris'],
  ['Honda', 'Civic'],
  ['Subaru', 'Impreza'],
  ['Toyota', 'C-HR'],
  ['Nissan', 'QASHQAI'],
  ['Ford', 'Puma'],
  ['Volkswagen', 'T-Roc'],
  ['BMW', 'X3'],
  ['Mercedes Benz', 'GLC-Class'],
  ['Isuzu', 'MU-X'],
];

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

/** Parse RFC 4180 CSV into rows of strings. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
      continue;
    }
    if (char === ',') {
      row.push(field);
      field = '';
      continue;
    }
    if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      continue;
    }
    if (char !== '\r') {
      field += char;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function asObjects(rows, source) {
  const header = rows[0];
  if (header === undefined) {
    throw new Error(`${source} is empty`);
  }
  const objects = [];
  for (const row of rows.slice(1)) {
    if (row.length === 1 && row[0] === '') {
      continue;
    }
    if (row.length !== header.length) {
      throw new Error(
        `${source} row ${String(objects.length + 2)} has ${String(row.length)} fields, expected ${String(header.length)}`,
      );
    }
    objects.push(Object.fromEntries(header.map((key, index) => [key, row[index] ?? ''])));
  }
  return objects;
}

function csvCell(value) {
  const text = String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

/** Render a header plus rows as CSV text with a trailing newline. */
export function toCsv(header, rows) {
  const lines = [header.map(csvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(csvCell).join(','));
  }
  return `${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function readCsv(path) {
  return asObjects(parseCsv(readFileSync(path, 'utf8')), path);
}

function slug(value) {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/-+/g, '-')
    .replaceAll(/^-|-$/g, '');
}

function money(value) {
  return value.toFixed(2);
}

function numberOr(value, fallback) {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function integerOr(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) ? parsed : fallback;
}

function variantIdOrNull(raw) {
  const parsed = Number.parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function escapeHtml(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function doorDetail(label) {
  const match = /\((\d)-\s*door\)/i.exec(label);
  return match?.[1] === undefined ? '' : `${match[1]} Door`;
}

function bodyOf(row) {
  const detail = doorDetail(row.vehicle_clean);
  const base = row.body_variant.trim();
  if (detail === '') {
    return base;
  }
  return base === '' ? detail : `${base} ${detail}`;
}

// ---------------------------------------------------------------------------
// Serialisation
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Compiler
// ---------------------------------------------------------------------------

function loadSkus(rootDir) {
  const rows = readCsv(join(rootDir, 'data', 'clickblades-skus.csv'));
  const catalog = {};
  const stockBySku = {};
  for (const row of rows) {
    const sku = row.sku.trim();
    if (sku === '') {
      throw new Error('data/clickblades-skus.csv has a row with no sku');
    }
    if (Object.hasOwn(catalog, sku)) {
      throw new Error(`data/clickblades-skus.csv repeats ${sku}`);
    }
    const role = row.position === 'rear' ? 'rear' : 'front';
    const stockRaw = (row.stock_qty ?? '').trim();
    const stockQty = integerOr(stockRaw, INVENTORY_QTY);
    stockBySku[sku] = stockQty > 0 ? stockQty : INVENTORY_QTY;
    catalog[sku] = {
      sku,
      role,
      sizeIn: numberOr(row.size_in, 0),
      priceAud: numberOr(row.price_aud, 0),
      variantId: variantIdOrNull(row.shopify_variant_id),
    };
  }
  return { catalog, stockBySku };
}

function loadAdaptors(rootDir) {
  const rows = readCsv(join(rootDir, 'data', 'clickblades-adaptors.csv'));
  const adaptors = {};
  for (const row of rows) {
    const position = row.position === 'rear' ? 'rear' : 'front';
    const code = row.connector_code.trim();
    if (code === '') {
      throw new Error('data/clickblades-adaptors.csv has a row with no connector_code');
    }
    const key = adaptorKeyFor(position, code);
    if (Object.hasOwn(adaptors, key)) {
      throw new Error(`data/clickblades-adaptors.csv repeats ${key}`);
    }
    const kitImageUrl = (row.matt_kit_image_url ?? '').trim();
    const videoUrl = (row.matt_fitting_video_url ?? '').trim();
    adaptors[key] = {
      code,
      sku: row.adaptor_sku.trim(),
      label: row.adaptor_label.trim(),
      position,
      arm: row.arm_code.trim(),
      needsStaffCheck: code === STAFF_CHECK_CODE,
      kitImageUrl: kitImageUrl === '' ? null : kitImageUrl,
      videoUrl: videoUrl === '' ? null : videoUrl,
    };
  }
  return adaptors;
}

function frontFitment(row, skuCatalog) {
  const passengerIn = row.passenger_in.trim();
  const passengerSku = row.front_passenger_sku.trim();
  if (passengerIn === '' && passengerSku !== '') {
    throw new Error(`${row.vehicle_clean} has a passenger SKU but no passenger size`);
  }
  if (passengerIn !== '' && passengerSku === '') {
    throw new Error(`${row.vehicle_clean} has a passenger size but no passenger SKU`);
  }
  if (!Object.hasOwn(skuCatalog, row.front_driver_sku.trim())) {
    throw new Error(`${row.vehicle_clean} references unknown driver SKU ${row.front_driver_sku}`);
  }

  const base = {
    adaptorCode: row.front_connector_code.trim() === STAFF_CHECK_CODE
      || row.front_connector_code.trim() === ''
      ? STAFF_CHECK_CODE
      : row.front_connector_code.trim(),
    videoSlot: row.front_video_slot.trim() === '' ? null : row.front_video_slot.trim(),
  };
  const driver = {
    in: numberOr(row.driver_in, 0),
    mm: numberOr(row.driver_mm, 0),
    sku: row.front_driver_sku.trim(),
  };

  if (passengerSku === '') {
    return { kind: 'single', driver, ...base };
  }
  if (!Object.hasOwn(skuCatalog, passengerSku)) {
    throw new Error(`${row.vehicle_clean} references unknown passenger SKU ${passengerSku}`);
  }
  const passenger = {
    in: numberOr(passengerIn, 0),
    mm: numberOr(row.passenger_mm, 0),
    sku: passengerSku,
  };
  return { kind: 'pair', driver, passenger, ...base };
}

function rearFitment(row, skuCatalog) {
  const bladeSku = row.rear_blade_sku.trim();
  if (row.has_rear !== 'Yes' || bladeSku === '') {
    return null;
  }
  if (!Object.hasOwn(skuCatalog, bladeSku)) {
    throw new Error(`${row.vehicle_clean} references unknown rear SKU ${bladeSku}`);
  }
  const connector = row.rear_connector_code.trim();
  return {
    rearIn: numberOr(row.rear_in, 0),
    rearMm: numberOr(row.rear_mm, 0),
    bladeSku,
    adaptorCode: connector === '' ? STAFF_CHECK_CODE : connector,
    videoSlot: row.rear_video_slot.trim() === '' ? null : row.rear_video_slot.trim(),
  };
}

/**
 * Compile the three source CSVs into the fitment index and the four docs CSVs.
 * Pure: reads files, returns strings, writes nothing.
 */
export function compileCatalog({ rootDir = ROOT } = {}) {
  const { catalog: skuCatalog, stockBySku } = loadSkus(rootDir);
  const adaptors = loadAdaptors(rootDir);
  const rows = readCsv(join(rootDir, 'data', 'clickblades-vehicles-au.csv'));

  const vehicles = [];
  const byKey = new Map();
  const duplicates = [];
  const staffChecks = [];
  const rearUnmapped = [];

  for (const row of rows) {
    const label = row.vehicle_clean.trim();
    const make = row.make.trim();
    const model = row.model.trim();
    const series = row.series.trim();
    const body = bodyOf(row);
    const yearFrom = integerOr(row.year_start, 0);
    const yearTo = integerOr(row.year_end, 0);
    const front = frontFitment(row, skuCatalog);
    const rear = rearFitment(row, skuCatalog);
    const identity = { make, model, series, body, yearFrom, yearTo };
    const id = vehicleId(identity);

    const vehicle = { id, ...identity, label, front, rear };
    const key = [make, model, series, body, String(yearFrom), String(yearTo)].join('|');
    const previous = byKey.get(key);

    if (previous !== undefined) {
      if (JSON.stringify(previous) === JSON.stringify(vehicle)) {
        duplicates.push({ label, id, keepId: previous.id });
        continue;
      }
      throw new Error(`two different vehicles share the fitment key ${key}: ${previous.label} and ${label}`);
    }

    byKey.set(key, vehicle);
    vehicles.push(vehicle);

    if (front.adaptorCode === STAFF_CHECK_CODE || rear?.adaptorCode === STAFF_CHECK_CODE) {
      staffChecks.push(vehicle);
    }
    if (row.has_rear === 'Yes' && rear === null) {
      rearUnmapped.push({ ...vehicle, hasRear: true });
    }
  }

  // The curated cars are the only vehicles with a kit product page on the
  // store today, so their handles travel with the index. The finder links a
  // car to /products/<handle> only when the handle is in this list.
  const topCars = resolveTopCars({ vehicles });
  const kitProductHandles = topCars.map((vehicle) => kitHandle(vehicle));
  // A handle is make, model, years and series, so two trims of one model share
  // it. Each kit product is built for exactly one of them, so the index also
  // names that trim. The finder links a car only when its own id is in here.
  const kitProductVehicleIds = topCars.map((vehicle) => vehicle.id);

  const index = {
    version: 1,
    store: STORE,
    currency: 'AUD',
    sourceRows: rows.length,
    kitProductHandles,
    kitProductVehicleIds,
    skuCatalog,
    adaptors,
    vehicles,
  };

  const problems = indexProblems(index);
  if (problems.length > 0) {
    throw new Error(`fitment index is not sound:\n${problems.join('\n')}`);
  }

  const stats = {
    sourceRows: index.sourceRows,
    vehicles: vehicles.length,
    makes: new Set(vehicles.map((vehicle) => vehicle.make)).size,
    skus: Object.keys(skuCatalog).length,
    adaptors: Object.keys(adaptors).length,
    staffCheck: staffChecks.length,
    rearUnmapped: rearUnmapped.length,
    duplicates: duplicates.length,
    topCars: topCars.length,
  };

  const skusCsv = buildSkusCsv(index, stockBySku);
  const top50Csv = buildTopCarsCsv(index, topCars);
  const adaptorMapCsv = buildAdaptorMapCsv(rootDir);
  const staffReviewCsv = buildStaffReviewCsv(index, staffChecks, rearUnmapped, duplicates);

  return {
    index,
    indexJson: encodeIndex(index),
    skusCsv,
    top50Csv,
    adaptorMapCsv,
    staffReviewCsv,
    stockBySku,
    stats,
    duplicates,
  };
}

/** The curated cars that actually have fitment in this index. */
function resolveTopCars(index) {
  const resolved = [];
  for (const [make, model] of TOP_CARS) {
    const vehicle = newestFitment(index, make, model);
    if (vehicle !== null) {
      resolved.push(vehicle);
    }
  }
  return resolved;
}

// ---------------------------------------------------------------------------
// Output: 73 physical blade SKUs after Matt's real SKU import
// ---------------------------------------------------------------------------

function bladeTitle(sku, entry) {
  const role = entry.role === 'rear' ? 'Rear' : 'Front';
  const family = sku.includes('SPRAY') || sku.includes('WET') ? 'Spray' : '';
  const size = Number.isInteger(entry.sizeIn) ? String(entry.sizeIn) : entry.sizeIn.toFixed(1);
  return `Click Blades ${size} in ${role}${family === '' ? '' : ` ${family}`} Wiper Blade`;
}

function buildSkusCsv(index, stockBySku) {
  const header = [
    'Handle',
    'Title',
    'Body (HTML)',
    'Vendor',
    'Product Category',
    'Type',
    'Tags',
    'Published',
    'Option1 Name',
    'Option1 Value',
    'Variant SKU',
    'Variant Grams',
    'Variant Inventory Tracker',
    'Variant Inventory Qty',
    'Variant Inventory Policy',
    'Variant Fulfillment Service',
    'Variant Price',
    'Variant Compare At Price',
    'Variant Requires Shipping',
    'Variant Taxable',
    'SEO Title',
    'SEO Description',
    'Status',
    'Metafield: custom.blade_size_in [number_decimal]',
    'Metafield: custom.blade_role [single_line_text_field]',
  ];

  const rows = Object.values(index.skuCatalog).map((entry) => {
    const size = Number.isInteger(entry.sizeIn) ? String(entry.sizeIn) : entry.sizeIn.toFixed(1);
    const role = entry.role === 'rear' ? 'rear' : 'front';
    const title = bladeTitle(entry.sku, entry);
    const handle = slug(entry.sku);
    const body = [
      `<p>${escapeHtml(title)}. Single blade, direct fit.</p>`,
      `<p>Size ${size} in. For the ${role === 'rear' ? 'rear window' : 'windscreen'}.</p>`,
    ].join('');
    const seoTitle = `${size} in ${role === 'rear' ? 'Rear' : 'Front'} Wiper Blade | Click Blades`;
    const seoDescription = `${title}. ${size} inch ${role} blade, $${money(entry.priceAud)} AUD. Ships from Australia.`;
    return [
      handle,
      title,
      body,
      'Click Blades',
      GOOGLE_CATEGORY,
      'Wiper Blade SKU',
      `Wiper Blades, ${role === 'rear' ? 'Rear Blades' : 'Front Blades'}, ${size} in`,
      'TRUE',
      'Size',
      `${size} in`,
      entry.sku,
      '0',
      'shopify',
      String(stockBySku[entry.sku] ?? INVENTORY_QTY),
      'deny',
      'manual',
      money(entry.priceAud),
      '',
      'TRUE',
      'TRUE',
      seoTitle,
      seoDescription,
      'active',
      size,
      role,
    ];
  });

  return toCsv(header, rows);
}

// ---------------------------------------------------------------------------
// Output: top 50 cars
// ---------------------------------------------------------------------------

function newestFitment(index, make, model) {
  const candidates = index.vehicles.filter(
    (vehicle) => vehicle.make === make && vehicle.model === model,
  );
  if (candidates.length === 0) {
    return null;
  }
  return candidates.slice().sort((a, b) => {
    if (b.yearTo !== a.yearTo) return b.yearTo - a.yearTo;
    if (b.yearFrom !== a.yearFrom) return b.yearFrom - a.yearFrom;
    return a.label.localeCompare(b.label);
  })[0];
}

function sizesSentence(vehicle) {
  const { front } = vehicle;
  if (front.kind === 'single') {
    return `Front blade: ${String(front.driver.in)} in (driver side)`;
  }
  const same = front.driver.in === front.passenger.in;
  return same
    ? `Front pair: two ${String(front.driver.in)} in blades`
    : `Front pair: ${String(front.driver.in)} in driver, ${String(front.passenger.in)} in passenger`;
}

function adaptorLabel(index, position, code) {
  const adaptor = index.adaptors[adaptorKeyFor(position, code)];
  if (adaptor === undefined) {
    throw new Error(`unknown ${position} adaptor ${code}`);
  }
  return adaptor;
}

function buildTopCarsCsv(index, topCars) {
  const header = [
    'Handle',
    'Title',
    'Body (HTML)',
    'Vendor',
    'Product Category',
    'Type',
    'Tags',
    'Published',
    'Option1 Name',
    'Option1 Value',
    'Variant SKU',
    'Variant Grams',
    'Variant Inventory Tracker',
    'Variant Inventory Qty',
    'Variant Inventory Policy',
    'Variant Fulfillment Service',
    'Variant Price',
    'Variant Compare At Price',
    'Variant Requires Shipping',
    'Variant Taxable',
    'Image Src',
    'Image Position',
    'Image Alt Text',
    'Gift Card',
    'SEO Title',
    'SEO Description',
    'Google Shopping / Google Product Category',
    'Google Shopping / Condition',
    'Google Shopping / Custom Product',
    'Status',
    'Metafield: custom.vehicle_make [single_line_text_field]',
    'Metafield: custom.vehicle_model [single_line_text_field]',
    'Metafield: custom.vehicle_series [single_line_text_field]',
    'Metafield: custom.vehicle_body [single_line_text_field]',
    'Metafield: custom.year_from [number_integer]',
    'Metafield: custom.year_to [number_integer]',
    'Metafield: custom.fitment_id [single_line_text_field]',
    'Metafield: custom.blade_sku_driver [single_line_text_field]',
    'Metafield: custom.blade_sku_passenger [single_line_text_field]',
    'Metafield: custom.blade_sku_rear [single_line_text_field]',
    'Metafield: custom.adaptor_code_front [single_line_text_field]',
    'Metafield: custom.adaptor_code_rear [single_line_text_field]',
    'Metafield: custom.video_slot_front [single_line_text_field]',
    'Metafield: custom.video_slot_rear [single_line_text_field]',
  ];

  const rows = [];

  for (const vehicle of topCars) {
    const { make, model } = vehicle;
    const handle = kitHandle(vehicle);
    const seriesSuffix = vehicle.series === '' ? '' : ` (${vehicle.series})`;
    const vehicleName = `${String(vehicle.yearFrom)}-${String(vehicle.yearTo)} ${make} ${model}${seriesSuffix}`;
    const frontAdaptor = adaptorLabel(index, 'front', vehicle.front.adaptorCode);
    const rearAdaptor =
      vehicle.rear === null ? null : adaptorLabel(index, 'rear', vehicle.rear.adaptorCode);

    const priceOf = (sku) => index.skuCatalog[sku]?.priceAud ?? 0;
    const frontPrice =
      priceOf(vehicle.front.driver.sku) +
      (vehicle.front.kind === 'pair' ? priceOf(vehicle.front.passenger.sku) : 0);
    const rearPrice = vehicle.rear === null ? 0 : priceOf(vehicle.rear.bladeSku);

    const items = [sizesSentence(vehicle), `Adaptor: ${frontAdaptor.label}`];
    if (vehicle.rear !== null && rearAdaptor !== null) {
      items.push(`Rear: ${String(vehicle.rear.rearIn)} in with ${rearAdaptor.label} adaptor`);
    }
    const staffNote =
      frontAdaptor.needsStaffCheck || (rearAdaptor !== null && rearAdaptor.needsStaffCheck)
        ? '<p>Our team confirms your adaptor before dispatch.</p>'
        : '';
    const body = [
      `<p>Direct-fit wiper blades for the ${escapeHtml(vehicle.label)}. No tools.</p>`,
      `<ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`,
      staffNote,
      '<p>Prices in AUD. Ships from Australia.</p>',
    ]
      .filter((part) => part !== '')
      .join('');

    const title = `${vehicleName} Wiper Blades | Click Blades`;
    const seoDescription = `${vehicleName} wiper blades, front pair${vehicle.rear === null ? '' : ' or front and rear'}, from $${money(frontPrice)} AUD. Direct fit with adaptor included.`;

    const productFields = [
      handle,
      title,
      body,
      'Click Blades',
      GOOGLE_CATEGORY,
      'Wiper Blade Set',
      ['Wiper Blades', make, model, vehicle.series === '' ? null : vehicle.series]
        .filter((tag) => tag !== null)
        .join(', '),
      'TRUE',
      'Kit',
    ];

    const variantTail = (price) => [
      '0',
      'shopify',
      String(INVENTORY_QTY),
      'continue',
      'manual',
      money(price),
      '',
      'TRUE',
      'TRUE',
      '',
      '',
      '',
      'FALSE',
      title,
      seoDescription,
      GOOGLE_CATEGORY,
      'new',
      'FALSE',
      'active',
      make,
      model,
      vehicle.series,
      vehicle.body,
      String(vehicle.yearFrom),
      String(vehicle.yearTo),
      vehicle.id,
      vehicle.front.driver.sku,
      vehicle.front.kind === 'pair' ? vehicle.front.passenger.sku : '',
      vehicle.rear?.bladeSku ?? '',
      vehicle.front.adaptorCode,
      vehicle.rear?.adaptorCode ?? '',
      vehicle.front.videoSlot ?? '',
      vehicle.rear?.videoSlot ?? '',
    ];

    const kitSlug = `${slug(make)}-${slug(model)}`.toUpperCase();
    rows.push([
      ...productFields,
      'Front Pair',
      `CB-KIT-${kitSlug}-FRONT`,
      ...variantTail(frontPrice),
    ]);
    if (vehicle.rear !== null) {
      rows.push([
        ...productFields,
        'Front & Rear',
        `CB-KIT-${kitSlug}-FRONT-REAR`,
        ...variantTail(frontPrice + rearPrice),
      ]);
    }
  }

  return toCsv(header, rows);
}

// ---------------------------------------------------------------------------
// Output: adaptor map for the fitting team
// ---------------------------------------------------------------------------

function buildAdaptorMapCsv(rootDir) {
  const rows = readCsv(join(rootDir, 'data', 'clickblades-adaptors.csv'));
  const header = [
    'position',
    'connector_code',
    'adaptor_sku',
    'adaptor_label',
    'arm_code',
    'car_count',
    'internal_ref',
    'fitting_video_url',
    'example_cars',
  ];
  const sorted = rows
    .map((row) => {
      const position = row.position === 'rear' ? 'rear' : 'front';
      const code = row.connector_code.trim();
      return [
        position,
        code,
        row.adaptor_sku.trim(),
        row.adaptor_label.trim(),
        row.arm_code.trim(),
        String(integerOr(row.car_count, 0)),
        `/pages/adaptors?position=${position}&code=${code}`,
        (row.matt_fitting_video_url ?? '').trim(),
        row.example_cars.trim(),
      ];
    })
    .sort((a, b) => {
      const byCount = Number.parseInt(b[5], 10) - Number.parseInt(a[5], 10);
      if (byCount !== 0) return byCount;
      return a[3].localeCompare(b[3]);
    });

  return toCsv(header, sorted);
}

// ---------------------------------------------------------------------------
// Output: staff review sheet
// ---------------------------------------------------------------------------

function buildStaffReviewCsv(index, staffChecks, rearUnmapped, duplicates) {
  const header = [
    'priority',
    'issue',
    'action',
    'fitment_id',
    'make',
    'model',
    'series',
    'body',
    'year_from',
    'year_to',
    'label',
    'has_rear',
    'driver_in',
    'passenger_in',
    'rear_in',
    'front_connector_code',
    'front_adaptor_sku',
    'rear_connector_code',
    'rear_blade_sku',
  ];

  const issueFor = (vehicle) => {
    const issues = [];
    if (vehicle.front.adaptorCode === STAFF_CHECK_CODE) {
      issues.push('front adaptor TBC');
    }
    if (vehicle.rear?.adaptorCode === STAFF_CHECK_CODE) {
      issues.push('rear adaptor TBC');
    }
    return issues;
  };

  const row = (vehicle, priority, issue, action) => {
    const frontAdaptor = index.adaptors[adaptorKeyFor('front', vehicle.front.adaptorCode)];
    const rearAdaptor =
      vehicle.rear === null ? undefined : index.adaptors[adaptorKeyFor('rear', vehicle.rear.adaptorCode)];
    return [
      String(priority),
      issue,
      action,
      vehicle.id,
      vehicle.make,
      vehicle.model,
      vehicle.series,
      vehicle.body,
      String(vehicle.yearFrom),
      String(vehicle.yearTo),
      vehicle.label,
      vehicle.rear === null ? 'No' : 'Yes',
      String(vehicle.front.driver.in),
      vehicle.front.kind === 'pair' ? String(vehicle.front.passenger.in) : '',
      vehicle.rear === null ? '' : String(vehicle.rear.rearIn),
      vehicle.front.adaptorCode,
      frontAdaptor?.sku ?? '',
      vehicle.rear === null ? '' : vehicle.rear.adaptorCode,
      vehicle.rear === null ? '' : rearAdaptor?.sku ?? '',
    ];
  };

  const rows = [];
  const seen = new Set();

  for (const vehicle of staffChecks) {
    seen.add(vehicle.id);
    rows.push(row(vehicle, 1, issueFor(vehicle).join(' + '), 'Confirm adaptor'));
  }

  for (const duplicate of duplicates) {
    const vehicle = index.vehicles.find((entry) => entry.id === duplicate.keepId);
    if (vehicle === undefined) {
      continue;
    }
    rows.push(
      row(vehicle, 2, 'duplicate source row, collapsed', `Identical to ${duplicate.keepId}; no action`),
    );
  }

  for (const vehicle of rearUnmapped) {
    if (seen.has(vehicle.id)) {
      continue;
    }
    seen.add(vehicle.id);
    rows.push(row(vehicle, 3, 'rear wiper present, blade not mapped', 'Map rear blade'));
  }

  for (const vehicle of index.vehicles) {
    if (seen.has(vehicle.id)) {
      continue;
    }
    rows.push(row(vehicle, 4, 'none', 'None'));
  }

  return toCsv(header, rows);
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

/** Write every output under the repo root. */
export function writeOutputs(rootDir, compiled) {
  const targets = [
    [join(rootDir, 'assets', 'cb-fitment-index.json'), compiled.indexJson],
    [join(rootDir, 'docs', 'clickblades-shopify-skus.csv'), compiled.skusCsv],
    [join(rootDir, 'docs', 'clickblades-top50-cars.csv'), compiled.top50Csv],
    [join(rootDir, 'docs', 'clickblades-matt-adaptor-map.csv'), compiled.adaptorMapCsv],
    [join(rootDir, 'docs', 'clickblades-staff-review-sheet.csv'), compiled.staffReviewCsv],
  ];
  for (const [path, body] of targets) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body);
  }
  return targets.map(([path]) => path);
}

function reportStats(stats) {
  const expectedKeys = [
    ['sourceRows', 'source rows'],
    ['vehicles', 'unique vehicles'],
    ['makes', 'makes'],
    ['skus', 'blade SKUs'],
    ['adaptors', 'adaptors'],
    ['staffCheck', 'adaptor TBC rows'],
    ['rearUnmapped', 'rear wiper without blade'],
    ['duplicates', 'duplicate source rows collapsed'],
    ['topCars', 'top cars'],
  ];
  for (const [key, label] of expectedKeys) {
    console.log(`${String(stats[key]).padStart(6)}  ${label}`);
  }
}

function assertExpected(stats) {
  const failures = [];
  const checks = [
    ['sourceRows', EXPECTED.sourceRows],
    ['vehicles', EXPECTED.vehicles],
    ['makes', EXPECTED.makes],
    ['skus', EXPECTED.skus],
    ['adaptors', EXPECTED.adaptors],
    ['staffCheck', EXPECTED.staffCheck],
    ['topCars', EXPECTED.topCars],
  ];
  for (const [key, want] of checks) {
    if (stats[key] !== want) {
      failures.push(`${key}: expected ${String(want)}, found ${String(stats[key])}`);
    }
  }
  return failures;
}

/** The fitment id each generated kit product was built for, in CSV order. */
function topCarsFitmentIds(text) {
  const rows = parseCsv(text);
  const at = rows[0].indexOf('Metafield: custom.fitment_id [single_line_text_field]');
  return [...new Set(rows.slice(1).map((cells) => cells[at]).filter((id) => id !== ''))];
}

/** Every generated product row must carry its declared stock. */
function assertInventory(text, label, expectedBySku = null) {
  const rows = parseCsv(text);
  const header = rows[0];
  if (header === undefined) {
    return [`${label} has no header`];
  }
  const at = header.indexOf('Variant Inventory Qty');
  if (at === -1) {
    return [`${label} has no Variant Inventory Qty column`];
  }
  const skuAt = header.indexOf('Variant SKU');
  const failures = [];
  rows.slice(1).forEach((row, index) => {
    const sku = skuAt === -1 ? '' : row[skuAt];
    const expected = expectedBySku === null ? INVENTORY_QTY : (expectedBySku[sku] ?? INVENTORY_QTY);
    if (row[at] !== String(expected)) {
      failures.push(
        `${label} row ${String(index + 1)} ships ${String(row[at])} units, expected ${String(expected)}`,
      );
    }
  });
  return failures;
}

function assertCsvShape(text, label) {
  const rows = parseCsv(text);
  const header = rows[0];
  const failures = [];
  if (header === undefined || header.length === 0) {
    failures.push(`${label} has no header`);
    return failures;
  }
  rows.forEach((row, index) => {
    if (row.length !== header.length) {
      failures.push(`${label} row ${String(index + 1)} has ${String(row.length)} fields, expected ${String(header.length)}`);
    }
  });
  return failures;
}

// ---------------------------------------------------------------------------
// Self-test
// ---------------------------------------------------------------------------

const FIXTURE_SKUS = `sku,position,size_in,price_aud,compare_at_aud,shopify_variant_id,stock_qty
24-FRONT,front,24,29.50,,0000000000000,300
19-FRONT,front,19,29.50,,0000000000000,
EF-REAR-9.5IN-10Q-HAVAL,rear,9.5,14.95,,0000000000000,100
12-REAR,rear,12,20.00,,0000000000000,1000
`;

const FIXTURE_ADAPTORS = `position,connector_code,adaptor_sku,adaptor_label,arm_code,car_count,matt_adaptor_sku,matt_kit_image_url,matt_fitting_video_url,reference_connector_img,reference_video_url,example_cars
front,aero,EF-ADP-AERO,Hook A1,hook,2,Hook A1,,https://www.youtube.com/watch?v=fixture,,https://www.youtube.com/watch?v=reference-should-not-leak,Hilux | Ranger
front,tbc,EF-ADP-TBC,Needs staff check,,1,,,,,,
rear,frame,EF-ADP-FRAME,Rear Frame,hook,1,,,,,https://www.youtube.com/watch?v=fixture2,Prado
rear,10q-haval,EF-ADP-10Q-HAVAL,Rear 10Q Haval,11q,1,,,,,,H6
`;

const FIXTURE_HEADER = `make,model,year_start,year_end,series,body_variant,vehicle_clean,has_rear,driver_in,driver_mm,passenger_in,passenger_mm,rear_in,rear_mm,front_connector_code,front_arm_code,rear_connector_code,rear_arm_code,front_driver_sku,front_passenger_sku,front_adaptor_sku,rear_blade_sku,front_video_slot,rear_video_slot`;

const FIXTURE_VEHICLES = `${FIXTURE_HEADER}
Toyota,Hilux,2015,2025,AN120,Ute,Toyota Hilux 2015-2025 (AN120) Ute,Yes,24,600,19,475,12,300,aero,hook,frame,hook,24-FRONT,19-FRONT,EF-ADP-AERO,12-REAR,video-front-aero,video-rear-frame
Isuzu,FX,2008,2026,,Truck,Isuzu FX 2008-2026,No,19,475,,,,,tbc,,,,19-FRONT,,EF-ADP-TBC,,video-front-aero,
Nissan,Pulsar,1990,1995,N14,Hatch,Nissan Pulsar 1990-1995 (N14) Hatch (2-door),Yes,24,600,19,475,12,300,aero,hook,frame,hook,24-FRONT,19-FRONT,EF-ADP-AERO,12-REAR,video-front-aero,video-rear-frame
Nissan,Pulsar,1990,1995,N14,Hatch,Nissan Pulsar 1990-1995 (N14) Hatch (4-door),Yes,24,600,24,600,9.5,238,aero,hook,10q-haval,11q,24-FRONT,24-FRONT,EF-ADP-AERO,EF-REAR-9.5IN-10Q-HAVAL,video-front-aero,video-rear-10q
Toyota,Hilux,2015,2025,AN120,Ute,Toyota Hilux 2015-2025 (AN120) Ute,Yes,24,600,19,475,12,300,aero,hook,frame,hook,24-FRONT,19-FRONT,EF-ADP-AERO,12-REAR,video-front-aero,video-rear-frame
Ford,Ranger,2011,2022,PY,Utility,Ford Ranger 2011-2022 (PY) Utility,Yes,24,600,19,475,,,aero,hook,,,24-FRONT,19-FRONT,EF-ADP-AERO,,video-front-aero,
`;

function buildFixtureTree(root) {
  mkdirSync(join(root, 'data'), { recursive: true });
  writeFileSync(join(root, 'data', 'clickblades-skus.csv'), FIXTURE_SKUS);
  writeFileSync(join(root, 'data', 'clickblades-adaptors.csv'), FIXTURE_ADAPTORS);
  writeFileSync(join(root, 'data', 'clickblades-vehicles-au.csv'), FIXTURE_VEHICLES);
}

function selfTest(rootDir = ROOT) {
  const failures = [];
  const sandbox = mkdtempSync(join(tmpdir(), 'cb-catalog-'));

  try {
    buildFixtureTree(sandbox);
    const fixture = compileCatalog({ rootDir: sandbox });

    const check = (condition, message) => {
      if (!condition) {
        failures.push(message);
      }
    };

    check(fixture.index.version === 1, 'fixture: version is not 1');
    check(fixture.index.currency === 'AUD', 'fixture: currency is not AUD');
    check(fixture.index.store === STORE, 'fixture: store handle is wrong');
    check(fixture.index.sourceRows === 6, `fixture: expected 6 source rows, found ${String(fixture.index.sourceRows)}`);
    check(fixture.stats.vehicles === 5, `fixture: expected 5 unique vehicles, found ${String(fixture.stats.vehicles)}`);
    check(fixture.stats.duplicates === 1, `fixture: expected 1 collapsed duplicate, found ${String(fixture.stats.duplicates)}`);
    check(fixture.stats.staffCheck === 1, `fixture: expected 1 staff check, found ${String(fixture.stats.staffCheck)}`);
    check(fixture.stats.rearUnmapped === 1, `fixture: expected 1 unmapped rear, found ${String(fixture.stats.rearUnmapped)}`);
    check(indexProblems(fixture.index).length === 0, 'fixture: index reported integrity problems');

    const hilux = fixture.index.vehicles.find((vehicle) => vehicle.make === 'Toyota');
    check(hilux !== undefined && hilux.front.kind === 'pair', 'fixture: Hilux front should be a pair');
    const single = fixture.index.vehicles.find((vehicle) => vehicle.make === 'Isuzu');
    check(single !== undefined && single.front.kind === 'single', 'fixture: single wiper truck lost its layout');
    check(single !== undefined && single.front.adaptorCode === STAFF_CHECK_CODE, 'fixture: missing front adaptor did not fall back to tbc');

    const pulsarTwoDoor = fixture.index.vehicles.find((vehicle) => vehicle.id.endsWith('2-door'));
    const pulsarFourDoor = fixture.index.vehicles.find((vehicle) => vehicle.id.endsWith('4-door'));
    check(pulsarTwoDoor !== undefined, 'fixture: 2-door Pulsar missing');
    check(pulsarFourDoor !== undefined, 'fixture: 4-door Pulsar missing');
    check(pulsarFourDoor !== undefined && pulsarFourDoor.rear !== null && pulsarFourDoor.rear.rearIn === 9.5, 'fixture: decimal 9.5 rear blade lost');
    check(
      pulsarTwoDoor !== undefined && pulsarFourDoor !== undefined && pulsarTwoDoor.id !== pulsarFourDoor.id,
      'fixture: 2-door and 4-door Pulsar collapsed into one id',
    );

    const fixtureJson = fixture.indexJson;
    check(fixtureJson.endsWith('}\n'), 'fixture: index JSON does not end with a newline');
    let parsed = null;
    try {
      parsed = JSON.parse(fixtureJson);
    } catch (error) {
      failures.push(`fixture: index JSON does not parse: ${error instanceof Error ? error.message : String(error)}`);
    }
    check(parsed !== null && Array.isArray(parsed.vehicles), 'fixture: index JSON has no vehicles array');

    failures.push(...assertCsvShape(fixture.skusCsv, 'fixture skus csv'));
    failures.push(...assertCsvShape(fixture.top50Csv, 'fixture top cars csv'));
    failures.push(...assertCsvShape(fixture.adaptorMapCsv, 'fixture adaptor map csv'));
    failures.push(...assertCsvShape(fixture.staffReviewCsv, 'fixture staff review csv'));
    const fixtureAeroAdaptor = fixture.index.adaptors[adaptorKeyFor('front', 'aero')];
    const fixtureFrameAdaptor = fixture.index.adaptors[adaptorKeyFor('rear', 'frame')];
    check(
      fixtureAeroAdaptor?.videoUrl === 'https://www.youtube.com/watch?v=fixture',
      'fixture: matt_fitting_video_url did not reach videoUrl',
    );
    check(
      fixtureFrameAdaptor?.videoUrl === null,
      'fixture: reference_video_url leaked into videoUrl',
    );
    const fixtureMapRows = parseCsv(fixture.adaptorMapCsv);
    const fixtureMapVideoAt = fixtureMapRows[0].indexOf('fitting_video_url');
    const fixtureMapAero = fixtureMapRows.find((row) => row[1] === 'aero');
    const fixtureMapFrame = fixtureMapRows.find((row) => row[1] === 'frame');
    check(
      fixtureMapAero?.[fixtureMapVideoAt] === 'https://www.youtube.com/watch?v=fixture',
      'fixture: adaptor map did not carry matt_fitting_video_url',
    );
    check(
      fixtureMapFrame?.[fixtureMapVideoAt] === '',
      'fixture: adaptor map promoted reference_video_url',
    );
    check(
      !fixture.adaptorMapCsv.includes('reference-should-not-leak') &&
        !fixture.adaptorMapCsv.includes('fixture2'),
      'fixture: adaptor map leaks a competitor reference video URL',
    );
    check(
      parseCsv(fixture.skusCsv).length - 1 === 4,
      'fixture: sku csv should carry 4 products',
    );
    const fixtureSkuRows = parseCsv(fixture.skusCsv);
    const fixtureSkuAt = fixtureSkuRows[0].indexOf('Variant SKU');
    const fixtureStockAt = fixtureSkuRows[0].indexOf('Variant Inventory Qty');
    const fixtureStock = Object.fromEntries(
      fixtureSkuRows.slice(1).map((row) => [row[fixtureSkuAt], row[fixtureStockAt]]),
    );
    check(fixtureStock['24-FRONT'] === '300', 'fixture: 24-FRONT stock_qty from the sheet did not reach the CSV');
    check(fixtureStock['19-FRONT'] === '100', 'fixture: blank stock_qty did not fall back to INVENTORY_QTY');
    check(fixtureStock['12-REAR'] === '1000', 'fixture: 12-REAR stock_qty from the sheet did not reach the CSV');

    check(
      fixture.stats.topCars === 2,
      `fixture: expected 2 curated cars with fitment in the fixture, found ${String(fixture.stats.topCars)}`,
    );
    check(
      JSON.stringify(fixture.index.kitProductHandles) ===
        JSON.stringify([
          ...new Set(parseCsv(fixture.top50Csv).slice(1).map((cells) => cells[0])),
        ]),
      'fixture: the index kit product handles do not match the top cars CSV handles',
    );
    check(
      JSON.stringify(fixture.index.kitProductVehicleIds) === JSON.stringify(topCarsFitmentIds(fixture.top50Csv)),
      'fixture: the index kit product vehicle ids do not match the top cars CSV fitment ids',
    );

    // A different pair of vehicles sharing one fitment key must fail loudly.
    writeFileSync(
      join(sandbox, 'data', 'clickblades-vehicles-au.csv'),
      `${FIXTURE_VEHICLES}Nissan,Pulsar,1990,1995,N14,Hatch,Nissan Pulsar 1990-1995 (N14) Hatch (2-door),No,24,600,19,475,,,aero,hook,,,24-FRONT,19-FRONT,EF-ADP-AERO,,video-front-aero,\n`,
    );
    let conflictThrew = false;
    try {
      compileCatalog({ rootDir: sandbox });
    } catch {
      conflictThrew = true;
    }
    check(conflictThrew, 'fixture: two different vehicles with one fitment key did not fail the build');
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }

  // The real data must satisfy every guarantee the brief states.
  const real = compileCatalog({ rootDir });
  failures.push(...assertExpected(real.stats));
  failures.push(...assertCsvShape(real.skusCsv, 'skus csv'));
  failures.push(...assertCsvShape(real.top50Csv, 'top cars csv'));
  failures.push(...assertCsvShape(real.adaptorMapCsv, 'adaptor map csv'));
  failures.push(...assertCsvShape(real.staffReviewCsv, 'staff review csv'));
  const realDataDir = join(rootDir, 'data');
  for (const name of readdirSync(realDataDir).filter((entry) => entry.endsWith('.csv')).sort()) {
    const text = readFileSync(join(realDataDir, name), 'utf8').toLowerCase();
    if (text.includes('uniwiper') || text.includes('wp-content')) {
      failures.push(`real data: ${name} carries a competitor brand or URL`);
    }
  }
  const realOutputs = [
    ['fitment index', real.indexJson],
    ['top cars CSV', real.top50Csv],
    ['adaptor map CSV', real.adaptorMapCsv],
    ['skus CSV', real.skusCsv],
    ['staff review CSV', real.staffReviewCsv],
  ];
  for (const [label, text] of realOutputs) {
    const lowered = text.toLowerCase();
    if (lowered.includes('uniwiper') || lowered.includes('wp-content')) {
      failures.push(`real data: ${label} carries a competitor brand or URL`);
    }
  }
  const rawAdaptorRows = parseCsv(readFileSync(join(realDataDir, 'clickblades-adaptors.csv'), 'utf8'));
  const mattVideoAt = rawAdaptorRows[0].indexOf('matt_fitting_video_url');
  const mattVideoUrls = new Set(
    rawAdaptorRows
      .slice(1)
      .map((cells) => (cells[mattVideoAt] ?? '').trim())
      .filter((url) => url !== ''),
  );
  for (const url of real.indexJson.match(/https?:\/\/(?:www\.)?(?:youtube\.com|youtu\.be)\/[^"\s]+/g) ?? []) {
    if (!mattVideoUrls.has(url)) {
      failures.push(`real data: fitment index carries a YouTube URL not supplied by matt_fitting_video_url: ${url}`);
    }
  }
  if (parseCsv(real.staffReviewCsv).length - 1 !== EXPECTED.sourceRows) {
    failures.push('real data: staff review sheet does not carry every source row');
  }
  failures.push(...assertInventory(real.skusCsv, 'skus csv', real.stockBySku));
  failures.push(...assertInventory(real.top50Csv, 'top cars csv'));
  const shippedBytes = Buffer.byteLength(real.indexJson, 'utf8');
  if (shippedBytes > MAX_INDEX_BYTES) {
    failures.push(
      `real data: fitment index is ${String(shippedBytes)} bytes, budget is ${String(MAX_INDEX_BYTES)}`,
    );
  }
  if (real.indexJson.includes('"id"')) {
    failures.push('real data: the index still stores a derived vehicle id');
  }
  const second = compileCatalog({ rootDir });
  if (second.indexJson !== real.indexJson) {
    failures.push('real data: compiler output is not deterministic');
  }
  const topRows = parseCsv(real.top50Csv).length - 1;
  if (topRows < EXPECTED.topCars) {
    failures.push(`real data: top cars CSV has ${String(topRows)} rows, expected at least ${String(EXPECTED.topCars)}`);
  }
  const csvHandles = [
    ...new Set(
      parseCsv(real.top50Csv)
        .slice(1)
        .map((cells) => cells[0])
        .filter((handle) => handle !== ''),
    ),
  ];
  if (JSON.stringify(real.index.kitProductHandles) !== JSON.stringify(csvHandles)) {
    failures.push('real data: the index kit product handles do not match the top cars CSV handles');
  }
  if (real.index.kitProductHandles.length !== EXPECTED.topCars) {
    failures.push(
      `real data: the index ships ${String(real.index.kitProductHandles.length)} kit product handles, expected ${String(EXPECTED.topCars)}`,
    );
  }
  if (JSON.stringify(real.index.kitProductVehicleIds) !== JSON.stringify(topCarsFitmentIds(real.top50Csv))) {
    failures.push('real data: the index kit product vehicle ids do not match the top cars CSV fitment ids');
  }
  if (real.index.kitProductVehicleIds.length !== EXPECTED.topCars) {
    failures.push(
      `real data: the index ships ${String(real.index.kitProductVehicleIds.length)} kit product vehicle ids, expected ${String(EXPECTED.topCars)}`,
    );
  }

  return failures;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function main() {
  const argv = process.argv.slice(2);

  if (argv.includes('--self-test')) {
    const failures = selfTest();
    if (failures.length > 0) {
      for (const failure of failures) {
        console.error(`FAIL ${failure}`);
      }
      console.error(`catalog self-test: ${String(failures.length)} failure(s)`);
      process.exit(1);
    }
    console.log('catalog self-test: fixtures and real data satisfy every invariant');
    return;
  }

  const compiled = compileCatalog({ rootDir: ROOT });
  const failures = assertExpected(compiled.stats);
  if (failures.length > 0) {
    for (const failure of failures) {
      console.error(`FAIL ${failure}`);
    }
    process.exit(1);
  }

  reportStats(compiled.stats);

  if (argv.includes('--build')) {
    const written = writeOutputs(ROOT, compiled);
    for (const path of written) {
      console.log(`wrote ${path.slice(ROOT.length + 1)}`);
    }
  }
}

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && process.argv[1].endsWith('build-catalog.mjs')) {
  main();
}
