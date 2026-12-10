/**
 * Car photo, car page link and header search tests.
 *
 * Three things here reach a shopper: the photo URL that spends a CarImages call,
 * the live car page link every result points at, and the vehicles the header
 * search says match. The search and the URL builder are pure functions over the
 * shipped index, so they are exercised without a browser.
 *
 * The live car page repaints an HTML skeleton, so its layout and heading
 * contracts are asserted on the Liquid that ships and the TypeScript that
 * hydrates it.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { buildCarImageUrl, vehicleImageUrl } from '../src/car-images.ts';
import { decodeIndex } from '../src/codec.ts';
import { matchVehicles, MAX_HEADER_RESULTS, normaliseTerm } from '../src/header-search.ts';
import { buildKitView } from '../src/kit.ts';
import { previewPageHref } from '../src/preview.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SHIPPED = JSON.parse(readFileSync(`${ROOT}assets/cb-fitment-index.json`, 'utf8'));
const INDEX = decodeIndex(SHIPPED);
const PRODUCT_SECTION = readFileSync(`${ROOT}sections/cb-product.liquid`, 'utf8');
const STAGE_SNIPPET = readFileSync(`${ROOT}snippets/cb-car-preview-stage.liquid`, 'utf8');
const PRODUCT_PAGE = readFileSync(`${ROOT}src/product-page.ts`, 'utf8');
const HERO = readFileSync(`${ROOT}sections/cb-hero.liquid`, 'utf8');
const CSS = readFileSync(`${ROOT}assets/cb-storefront.css`, 'utf8');

const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

/** The direct children of the first element whose opening tag carries `marker`. */
function directChildren(html, marker) {
  const start = html.indexOf(marker);
  assert.ok(start >= 0, `no element was marked ${marker}`);
  const tag = /<(\/?)([a-zA-Z][\w-]*)\b[^>]*?(\/?)>/g;
  tag.lastIndex = html.indexOf('>', start) + 1;
  const children = [];
  let depth = 1;
  for (let match = tag.exec(html); match !== null; match = tag.exec(html)) {
    const [, closing, name, selfClosing] = match;
    const voids = VOID_TAGS.has(name.toLowerCase()) || selfClosing === '/';
    if (closing === '/') {
      depth -= 1;
      if (depth === 0) {
        return children;
      }
      continue;
    }
    if (depth === 1) {
      children.push(name.toLowerCase());
    }
    if (!voids) {
      depth += 1;
    }
  }
  assert.fail(`the element marked ${marker} never closed`);
}

/** The text of one top-level function in a TypeScript module. */
function functionBody(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} is missing`);
  const end = source.indexOf('\n}', start);
  assert.ok(end > start, `${name} never closed`);
  return source.slice(start, end);
}

/** Render the one Liquid conditional the related heading uses, for both cases. */
function renderRelatedHeading(template, make) {
  return template
    .replace(/\{%\s*if v_make != blank\s*%\}([\s\S]*?)\{%\s*endif\s*%\}/g, make === '' ? '' : '$1')
    .replace(/\{\{\s*v_make\s*\}\}/g, make)
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------------------
// Car photo URL
// ---------------------------------------------------------------------------

test('a blank CarImages key asks for no photo, so the silhouette shows', () => {
  const base = { make: 'Toyota', model: 'Hilux', year: 2025, key: '' };
  assert.equal(buildCarImageUrl(base), null);
  assert.equal(buildCarImageUrl({ ...base, key: '   ' }), null);
});

test('a key builds the exact front-three-quarter photo URL', () => {
  assert.equal(
    buildCarImageUrl({ make: 'Mazda', model: 'CX-5', year: 2025, key: 'abc123' }),
    'https://carimagesapi.com/image?make=Mazda&model=CX-5&year=2025&view=front34&width=400&format=webp&key=abc123',
  );
});

test('a model name with a space is URL encoded, never sent raw', () => {
  const url = buildCarImageUrl({ make: 'BMW', model: '2 Series', year: 2026, key: 'k-1', width: 320 });
  assert.ok(url !== null);
  assert.equal(url.includes('model=2%20Series'), true);
  assert.equal(url.includes('model=2 Series'), false);
  assert.equal(url.includes('width=320'), true);
  assert.equal(url.endsWith('&key=k-1'), true);
});

test('a car photo is quoted at the newest model year of its fitment', () => {
  const vehicle = INDEX.vehicles.find((entry) => entry.model === 'RAV4');
  assert.ok(vehicle !== undefined);
  const url = vehicleImageUrl(vehicle, 'free-key', 240);
  assert.ok(url !== null);
  assert.equal(url.includes(`year=${String(vehicle.yearTo)}`), true);
  assert.equal(url.includes('width=240'), true);
});

// ---------------------------------------------------------------------------
// Live car page link
// ---------------------------------------------------------------------------

test('every vehicle gets a live car page at /search?car=<id>', () => {
  const vehicle = INDEX.vehicles.find((entry) => entry.make === 'BMW' && entry.model === '2 Series');
  assert.ok(vehicle !== undefined);
  assert.equal(previewPageHref(vehicle), `/search?car=${encodeURIComponent(vehicle.id)}`);
  assert.equal(previewPageHref(vehicle).startsWith('/search?car='), true);
  assert.equal(INDEX.vehicles.every((entry) => previewPageHref(entry).includes(entry.id)), true);
});

// ---------------------------------------------------------------------------
// Header search matching
// ---------------------------------------------------------------------------

test('a short query does not open the dropdown', () => {
  assert.deepEqual(matchVehicles(INDEX, ''), []);
  assert.deepEqual(matchVehicles(INDEX, 't'), []);
  assert.equal(normaliseTerm('  CX-5  '), 'cx 5');
});

test('"Toyota Hilux" returns Hilux fits, newest generation first', () => {
  const matches = matchVehicles(INDEX, 'Toyota Hilux');
  assert.ok(matches.length > 0, 'no Hilux matched');
  assert.ok(matches.length <= MAX_HEADER_RESULTS);
  assert.equal(
    matches.every((vehicle) => vehicle.make === 'Toyota' && vehicle.model === 'Hilux'),
    true,
  );
  const years = matches.map((vehicle) => vehicle.yearTo);
  assert.deepEqual(years, years.slice().sort((a, b) => b - a));
});

test('"BMW 2 Series" returns the two 2 Series generations', () => {
  const matches = matchVehicles(INDEX, 'BMW 2 Series');
  assert.ok(matches.length >= 2);
  assert.equal(
    matches.every((vehicle) => vehicle.make === 'BMW' && vehicle.model === '2 Series'),
    true,
  );
  assert.equal(new Set(matches.map((vehicle) => vehicle.series)).size, matches.length);
});

test('"BYD Atto" returns the Atto models that really exist', () => {
  const matches = matchVehicles(INDEX, 'BYD Atto');
  const models = new Set(matches.map((vehicle) => vehicle.model));
  assert.equal(matches.every((vehicle) => vehicle.make === 'BYD'), true);
  assert.ok(models.has('Atto 3'), 'Atto 3 is missing from its own search');
  assert.ok(models.size >= 2);
});

test('a year word filters the model-year range instead of matching text', () => {
  const matches = matchVehicles(INDEX, 'RAV4 2021');
  assert.ok(matches.length > 0);
  for (const vehicle of matches) {
    assert.equal(vehicle.model, 'RAV4');
    assert.ok(vehicle.yearFrom <= 2021 && vehicle.yearTo >= 2021, `${vehicle.label} was not on sale in 2021`);
  }
  assert.ok(matches.some((vehicle) => vehicle.series === 'XA50'), 'the 2021 RAV4 is missing');
});

test('a hyphenated model matches with or without the hyphen', () => {
  const withHyphen = matchVehicles(INDEX, 'Mazda CX-5');
  const withoutHyphen = matchVehicles(INDEX, 'Mazda CX 5');
  assert.ok(withHyphen.length > 0);
  assert.deepEqual(
    withHyphen.map((vehicle) => vehicle.id),
    withoutHyphen.map((vehicle) => vehicle.id),
  );
});

test('a query that matches nothing returns an empty list, never a wrong car', () => {
  assert.deepEqual(matchVehicles(INDEX, 'Toyota Hilux 1975'), []);
  assert.deepEqual(matchVehicles(INDEX, 'zzzz'), []);
});

// ---------------------------------------------------------------------------
// Live car page: layout, heading and kit preview
// ---------------------------------------------------------------------------

test('the car page grid holds two columns: the visual column, then the buy column', () => {
  const gridStart = PRODUCT_SECTION.indexOf('<div class="cb-product__grid">');
  assert.ok(gridStart >= 0, 'the car page has no product grid');
  const renderAt = PRODUCT_SECTION.indexOf("{% render 'cb-car-preview-stage'", gridStart);
  const buyAt = PRODUCT_SECTION.indexOf('<div class="cb-product__buy">', gridStart);
  assert.ok(renderAt > gridStart, 'the grid does not render the stage');
  assert.ok(buyAt > renderAt, 'the buy column must follow the stage');
  assert.equal(
    PRODUCT_SECTION.split("{% render 'cb-car-preview-stage'").length - 1,
    1,
    'the stage is rendered more than once',
  );
  // No other raw element sits beside the buy column, so the grid has two children.
  assert.deepEqual(directChildren(PRODUCT_SECTION, '<div class="cb-product__grid">'), ['div']);
});

test('the visual column wraps the stage and its thumbnails in one element', () => {
  assert.equal(STAGE_SNIPPET.split('<div class="cb-product__visual">').length - 1, 1);
  assert.deepEqual(directChildren(STAGE_SNIPPET, '<div class="cb-product__visual">'), ['div', 'ul']);
  const wrapperAt = STAGE_SNIPPET.indexOf('<div class="cb-product__visual">');
  const thumbsAt = STAGE_SNIPPET.indexOf('<ul class="cb-stage__thumbs"');
  assert.ok(thumbsAt > wrapperAt, 'the thumbnails sit outside the visual column');
});

test('the visual column stacks its children instead of drawing a second card', () => {
  const rule = /\.cb-product__visual \{([^}]*)\}/.exec(CSS);
  assert.ok(rule !== null, 'the visual column has no style');
  assert.match(rule[1], /display: grid/);
  assert.doesNotMatch(rule[1], /border:|box-shadow:|background:/);
});

test('the related heading reads "More Toyota models", never "More models models"', () => {
  const heading = /<h2[^>]*data-cb-related-heading[^>]*>([\s\S]*?)<\/h2>/.exec(PRODUCT_SECTION);
  assert.ok(heading !== null, 'the related heading carries no data-cb-related-heading hook');
  assert.equal(renderRelatedHeading(heading[1], 'Toyota'), 'More Toyota models');
  assert.equal(renderRelatedHeading(heading[1], ''), 'More models');
});

test('the car page names the make in the related heading once it resolves', () => {
  assert.match(PRODUCT_PAGE, /heading\.textContent = `More \$\{view\.vehicle\.make\} models`;/);
});

test('the first warehouse pick slip is the kit the chooser starts on', () => {
  assert.match(PRODUCT_PAGE, /renderPickSlipInto\(view, selectedKey\(\)\);/);
  assert.doesNotMatch(PRODUCT_PAGE, /renderPickSlipInto\(view, view\.kits\.some/);
  assert.doesNotMatch(PRODUCT_PAGE, /renderPickSlipInto\(view, '\w/);
});

test('a car with a rear wiper can pick Rear Only and read its own price', () => {
  const vehicle = INDEX.vehicles.find((entry) => entry.rear !== null);
  assert.ok(vehicle !== undefined, 'no car in the index has a rear wiper');
  const view = buildKitView(INDEX, vehicle);
  const rear = view.kits.find((kit) => kit.key === 'rear');
  assert.ok(rear !== undefined, `${vehicle.label} offers no Rear Only kit`);
  assert.deepEqual(rear.skus, [vehicle.rear.bladeSku]);
  assert.ok(rear.aud > 0, 'the Rear Only kit quotes no price');
  const frontAndRear = view.kits.find((kit) => kit.key === 'front-rear');
  assert.ok(frontAndRear !== undefined);
  assert.ok(rear.aud < frontAndRear.aud, 'Rear Only must cost less than Front + Rear');
});

test('no kit option is greyed out, so the Rear Only preview is reachable', () => {
  const chooser = functionBody(PRODUCT_PAGE, 'renderKitChooser');
  assert.doesNotMatch(chooser, /disabled/);
  assert.match(chooser, /'data-cb-kit-key': kit\.key/);
});

test('every popular chip in the hero names a car the index really has', () => {
  const chips = HERO.match(/<button[^>]*data-cb-chip[^>]*>/g) ?? [];
  assert.ok(chips.length > 0, 'the hero has no popular chips');
  assert.doesNotMatch(HERO, /data-cb-chip[^>]*\sdata-make=/);
  for (const tag of chips) {
    const make = /data-cb-make="([^"]+)"/.exec(tag)?.[1];
    const model = /data-cb-model="([^"]+)"/.exec(tag)?.[1];
    assert.ok(make !== undefined && model !== undefined, `chip without data-cb-make/data-cb-model: ${tag}`);
    assert.equal(
      INDEX.vehicles.some((entry) => entry.make === make && entry.model === model),
      true,
      `${make} ${model} is not in the fitment index`,
    );
  }
});

test('the finder reads the chip attributes as the camelCase dataset keys', () => {
  const finder = readFileSync(`${ROOT}src/finder.ts`, 'utf8');
  assert.match(finder, /dataset\['cbMake'\]/);
  assert.match(finder, /dataset\['cbModel'\]/);
});
