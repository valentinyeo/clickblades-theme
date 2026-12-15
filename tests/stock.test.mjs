/**
 * Per-car and per-SKU out-of-stock rules.
 *
 * Matt marks a car or a blade size out of stock in theme settings or lets
 * Shopify's own availability do it. These tests pin the parsing, the whole-word
 * vehicle match, the kit-specific SKU rule and the contact form's notify-me
 * copy so a shopper never sees an add-to-cart button that cannot work.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { decodeIndex } from '../src/codec.ts';
import { contactMessage, readContactPrefill } from '../src/contact.ts';
import {
  checkKitStock,
  DEFAULT_OUT_OF_STOCK_MESSAGE,
  isVehicleOutOfStock,
  parseStockConfig,
  readStockConfig,
} from '../src/stock.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const INDEX = decodeIndex(
  JSON.parse(readFileSync(join(ROOT, 'assets/cb-fitment-index.json'), 'utf8')),
);

function vehicleById(id) {
  const vehicle = INDEX.vehicles.find((entry) => entry.id === id);
  assert.ok(vehicle !== undefined, `missing vehicle ${id}`);
  return vehicle;
}

const HILUX = vehicleById('toyota-hilux-2015-2026-ute');
const ABARTH_124 = vehicleById('abarth-124-2015-2023-348');
const MAZDA_3 = vehicleById('mazda-3-2019-2026-bp-hatch');
const MAZDA_323 = vehicleById('mazda-323-1998-2004-bj-sedan');

const FRONT_LINES = [
  { role: 'front', sizeIn: 22, sku: 'EF-BLADE-22IN' },
  { role: 'front', sizeIn: 22, sku: 'EF-BLADE-22IN' },
];
const REAR_LINE = { role: 'rear', sizeIn: 12, sku: 'EF-BLADE-12IN' };
const FRONT_REAR_LINES = [...FRONT_LINES, REAR_LINE];
const REAR_LINES = [REAR_LINE];
const EMPTY = parseStockConfig();

// ---------------------------------------------------------------------------
// Parsing the settings
// ---------------------------------------------------------------------------

test('parseStockConfig splits newlines, pipes and commas and drops comments', () => {
  const config = parseStockConfig({
    cars:
      'Toyota Hilux 2015-2026 Ute\n# a comment, with a comma inside\nAbarth 124, Mazda 3 | toyota-hilux-2015-2026-ute\n\n',
    skus: 'EF-BLADE-22IN\nrear:12, front:22 | # not a rule\n',
    note: '  Back in a week.  ',
  });
  assert.deepEqual(config.cars, [
    'Toyota Hilux 2015-2026 Ute',
    'Abarth 124',
    'Mazda 3',
    'toyota-hilux-2015-2026-ute',
  ]);
  assert.deepEqual(config.skus, ['EF-BLADE-22IN', 'rear:12', 'front:22']);
  assert.equal(config.note, 'Back in a week.');
});

test('parseStockEntries drops a pipe-joined leading comment without losing entries', () => {
  const config = parseStockConfig({
    cars: '# Out of stock this week|Toyota Hilux 2015-2026 Ute|Abarth 124',
  });
  assert.deepEqual(config.cars, ['Toyota Hilux 2015-2026 Ute', 'Abarth 124']);
});

test('parseStockEntries drops a pipe-joined comment with commas instead of turning words into rules', () => {
  const config = parseStockConfig({
    cars: 'Toyota Hilux|# waiting on stock, back Friday|Abarth 124',
  });
  assert.deepEqual(config.cars, ['Toyota Hilux', 'Abarth 124']);
  assert.equal(config.cars.includes('back Friday'), false);
});

test('parseStockConfig treats blank and missing settings as empty rules', () => {
  assert.deepEqual(parseStockConfig(), { cars: [], skus: [], note: '' });
  assert.deepEqual(parseStockConfig({ cars: ' \n\t ', skus: '\r\n', note: '   ' }), {
    cars: [],
    skus: [],
    note: '',
  });
});

test('readStockConfig reads the three meta tags the layout publishes', () => {
  const contents = {
    'meta[name="cb-oos-cars"]': 'Toyota Hilux 2015-2026 Ute|Abarth 124',
    'meta[name="cb-oos-skus"]': 'EF-BLADE-22IN|rear:12',
    'meta[name="cb-oos-note"]': ' Back in two weeks ',
  };
  const root = {
    querySelector(selector) {
      const content = contents[selector];
      if (content === undefined) {
        return null;
      }
      return { getAttribute: (name) => (name === 'content' ? content : null) };
    },
  };
  const config = readStockConfig(root);
  assert.deepEqual(config.cars, ['Toyota Hilux 2015-2026 Ute', 'Abarth 124']);
  assert.deepEqual(config.skus, ['EF-BLADE-22IN', 'rear:12']);
  assert.equal(config.note, 'Back in two weeks');
});

// ---------------------------------------------------------------------------
// Which vehicle is out of stock
// ---------------------------------------------------------------------------

test('a manual car rule matches the exact fitment id, full label or make and model', () => {
  assert.equal(
    isVehicleOutOfStock(HILUX, parseStockConfig({ cars: 'TOYOTA-HILUX-2015-2026-UTE' })),
    true,
  );
  assert.equal(
    isVehicleOutOfStock(HILUX, parseStockConfig({ cars: 'Toyota Hilux 2015-2026 Ute' })),
    true,
  );
  assert.equal(isVehicleOutOfStock(ABARTH_124, parseStockConfig({ cars: 'Abarth 124' })), true);
  assert.equal(isVehicleOutOfStock(HILUX, parseStockConfig({ cars: 'Hilux 2015-2026' })), true);
  assert.equal(isVehicleOutOfStock(HILUX, EMPTY), false);
});

test('accented vehicle names match plain ASCII rules', () => {
  const citroen = {
    id: 'citroen-c3-2017-2024-hatch',
    label: 'Citroën C3 2017-2024 Hatch',
    make: 'Citroën',
    model: 'C3',
  };
  const skoda = {
    id: 'skoda-octavia-2020-2024-wagon',
    label: 'Škoda Octavia 2020-2024 Wagon',
    make: 'Škoda',
    model: 'Octavia',
  };
  assert.equal(isVehicleOutOfStock(citroen, parseStockConfig({ cars: 'Citroen C3' })), true);
  assert.equal(isVehicleOutOfStock(skoda, parseStockConfig({ cars: 'Skoda Octavia' })), true);
});

test('Mazda 3 matches the Mazda 3 and never the Mazda 323', () => {
  const config = parseStockConfig({ cars: 'Mazda 3' });
  assert.equal(isVehicleOutOfStock(MAZDA_3, config), true);
  assert.equal(isVehicleOutOfStock(MAZDA_323, config), false);
});

// ---------------------------------------------------------------------------
// Which kit is out of stock
// ---------------------------------------------------------------------------

test('a manual car rule takes priority and uses the default or custom note', () => {
  const blank = parseStockConfig({ cars: 'Toyota Hilux 2015-2026 Ute' });
  assert.deepEqual(checkKitStock(HILUX, FRONT_LINES, blank), {
    available: false,
    reason: 'manual-car',
    message: DEFAULT_OUT_OF_STOCK_MESSAGE,
  });

  const custom = parseStockConfig({
    cars: 'Toyota Hilux 2015-2026 Ute',
    skus: 'EF-BLADE-22IN',
    note: '  Back in two weeks.  ',
  });
  assert.deepEqual(checkKitStock(HILUX, FRONT_LINES, custom, { available: false, tags: [] }), {
    available: false,
    reason: 'manual-car',
    message: 'Back in two weeks.',
  });
});

test('a manual SKU marks every kit that carries that blade SKU', () => {
  const config = parseStockConfig({ skus: 'ef-blade-22in' });
  assert.deepEqual(checkKitStock(HILUX, FRONT_LINES, config), {
    available: false,
    reason: 'manual-sku',
    message: DEFAULT_OUT_OF_STOCK_MESSAGE,
  });
  assert.equal(checkKitStock(HILUX, REAR_LINES, config).available, true);
});

test('a rear size rule blocks Front + Rear and Rear Only while Front Only stays in stock', () => {
  const config = parseStockConfig({ skus: 'rear:12' });
  assert.equal(checkKitStock(HILUX, FRONT_LINES, config).available, true);

  const frontRear = checkKitStock(HILUX, FRONT_REAR_LINES, config);
  assert.equal(frontRear.available, false);
  assert.equal(frontRear.reason, 'manual-sku');

  const rearOnly = checkKitStock(HILUX, REAR_LINES, config);
  assert.equal(rearOnly.available, false);
  assert.equal(rearOnly.reason, 'manual-sku');
});

test('a front size rule blocks every kit with a front blade and leaves Rear Only in stock', () => {
  const config = parseStockConfig({ skus: 'front:22' });
  assert.equal(checkKitStock(HILUX, FRONT_LINES, config).available, false);
  assert.equal(checkKitStock(HILUX, FRONT_REAR_LINES, config).available, false);
  assert.equal(checkKitStock(HILUX, REAR_LINES, config).available, true);
});

test('Shopify product availability, tags and the selected variant all count as unavailable', () => {
  const productOff = checkKitStock(HILUX, FRONT_LINES, EMPTY, {
    available: false,
    tags: [],
    variants: [],
  });
  assert.equal(productOff.available, false);
  assert.equal(productOff.reason, 'shopify-unavailable');

  const tagged = checkKitStock(HILUX, FRONT_LINES, EMPTY, {
    available: true,
    tags: ['Wiper Blades', 'Out-Of-Stock'],
    variants: [],
  });
  assert.equal(tagged.available, false);
  assert.equal(tagged.reason, 'shopify-unavailable');

  const variants = [
    { id: 101, title: 'Front Only', available: true },
    { id: 102, title: 'Front + Rear', available: false },
  ];
  assert.equal(
    checkKitStock(HILUX, FRONT_LINES, EMPTY, {
      available: true,
      tags: [],
      variants,
      selectedVariantId: 101,
    }).available,
    true,
  );
  const selectedOff = checkKitStock(HILUX, FRONT_REAR_LINES, EMPTY, {
    available: true,
    tags: [],
    variants,
    selectedVariantId: 102,
  });
  assert.equal(selectedOff.available, false);
  assert.equal(selectedOff.reason, 'shopify-unavailable');
});

test('a live car page with no Shopify product is never marked unavailable by null availability', () => {
  assert.deepEqual(
    checkKitStock(HILUX, FRONT_LINES, EMPTY, { available: null, tags: [], variants: [] }),
    { available: true },
  );
});

test('Shopify unavailability outranks a manual SKU rule', () => {
  const config = parseStockConfig({ skus: 'EF-BLADE-22IN', note: 'Back soon.' });
  const result = checkKitStock(HILUX, FRONT_LINES, config, { available: false, tags: [] });
  assert.equal(result.available, false);
  assert.equal(result.reason, 'shopify-unavailable');
  assert.equal(result.message, 'Back soon.');
});

// ---------------------------------------------------------------------------
// Contact form prefill
// ---------------------------------------------------------------------------

test('reason=out-of-stock prefills the contact body with the vehicle notify-me message', () => {
  const prefill = readContactPrefill(
    '?contact=1&vehicle=Toyota%20Hilux%202015-2026%20Ute&reason=out-of-stock',
  );
  assert.equal(prefill.requested, true);
  assert.equal(prefill.vehicle, 'Toyota Hilux 2015-2026 Ute');
  assert.equal(prefill.reason, 'out-of-stock');
  assert.equal(
    contactMessage(prefill),
    'Please notify me when wiper blades for Toyota Hilux 2015-2026 Ute are back in stock.',
  );

  const contactPage = readContactPrefill('?vehicle=Mazda%20CX-5&reason=out-of-stock');
  assert.equal(contactPage.requested, false);
  assert.equal(contactPage.reason, 'out-of-stock');
  assert.equal(
    contactMessage(contactPage),
    'Please notify me when wiper blades for Mazda CX-5 are back in stock.',
  );
  assert.equal(contactMessage(readContactPrefill('?vehicle=Hilux')), '');
});

// ---------------------------------------------------------------------------
// Theme markup and settings
// ---------------------------------------------------------------------------

test('the Stock and Availability settings group has three settings and no blank defaults', () => {
  const schema = JSON.parse(readFileSync(join(ROOT, 'config/settings_schema.json'), 'utf8'));
  const group = schema.find((entry) => entry.name === 'Stock & Availability');
  assert.ok(group !== undefined, 'Stock & Availability settings group is missing');
  assert.deepEqual(
    group.settings.map((setting) => setting.id),
    ['out_of_stock_cars', 'out_of_stock_skus', 'out_of_stock_note'],
  );
  for (const setting of group.settings) {
    assert.equal(Object.hasOwn(setting, 'default'), false, `${setting.id} must not set a default`);
  }
});

test('the layout publishes the out-of-stock meta tags and normalizes newlines to pipes', () => {
  const layout = readFileSync(join(ROOT, 'layout/theme.liquid'), 'utf8');
  assert.match(
    layout,
    /<meta name="cb-oos-cars" content="\{\{ settings\.out_of_stock_cars \| default: '' \| escape \| newline_to_br \| strip_newlines \| replace: '<br \/>', '\|' \}\}">/,
  );
  assert.match(
    layout,
    /<meta name="cb-oos-skus" content="\{\{ settings\.out_of_stock_skus \| default: '' \| escape \| newline_to_br \| strip_newlines \| replace: '<br \/>', '\|' \}\}">/,
  );
  assert.match(layout, /<meta name="cb-oos-note" content="\{\{ settings\.out_of_stock_note \| default: '' \| strip \| escape \}\}">/);
  assert.doesNotMatch(layout, /cb_oos_newline/);
});

test('the product payload and page carry the out-of-stock hooks', () => {
  const product = readFileSync(join(ROOT, 'sections/cb-product.liquid'), 'utf8');
  assert.match(product, /"available": \{% if is_product_page %\}\{\{ product\.available \| json \}\}/);
  assert.match(product, /"tags": \{% if is_product_page %\}\{\{ product\.tags \| json \}\}/);
  assert.match(product, /"available": \{\{ variant\.available \| json \}\}/);
  assert.match(product, /data-cb-stock-badge hidden/);
  assert.match(product, /data-cb-oos-panel hidden/);
  assert.match(product, /data-cb-oos-note/);
  assert.match(product, /data-cb-oos-notify/);
  const contact = readFileSync(join(ROOT, 'sections/cb-contact.liquid'), 'utf8');
  assert.match(contact, /data-cb-contact-body/);
});

test('the out-of-stock notify link forwards the active spray style', () => {
  const source = readFileSync(join(ROOT, 'src/product-page.ts'), 'utf8');
  assert.match(source, /bladeStyle === 'spray' \? '&style=spray' : ''/);
});

test('a permanently disabled out-of-stock button shows a not-allowed cursor', () => {
  const css = readFileSync(join(ROOT, 'assets/cb-storefront.css'), 'utf8');
  assert.match(css, /\.cb-btn\[data-cb-oos="true"\]:disabled\s*\{\s*cursor:\s*not-allowed;\s*\}/);
  const source = readFileSync(join(ROOT, 'src/product-page.ts'), 'utf8');
  assert.match(source, /addButton\.dataset\['cbOos'\] = 'true'/);
});

test('the finder and header search rows show a subtle out-of-stock pill', () => {
  for (const file of ['src/finder.ts', 'src/header-search.ts']) {
    const source = readFileSync(join(ROOT, file), 'utf8');
    assert.match(source, /cb-badge cb-badge--oos/);
    assert.match(source, /Out of stock/);
  }
  const css = readFileSync(join(ROOT, 'assets/cb-storefront.css'), 'utf8');
  assert.match(css, /\.cb-badge--oos\s*\{/);
  assert.match(css, /\.cb-oos-panel\s*\{/);
  assert.match(css, /\.cb-badge\[hidden\]\s*\{\s*display: none;/);
});
