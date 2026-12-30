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
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { buildCarImageUrl, vehicleImageUrl } from '../src/car-images.ts';
import { decodeIndex } from '../src/codec.ts';
import { finderChoice } from '../src/finder.ts';
import { matchVehicles, MAX_HEADER_RESULTS, normaliseTerm } from '../src/header-search.ts';
import { buildKitView } from '../src/kit.ts';
import { previewPageHref } from '../src/preview.ts';
import { featureCarImageUrl } from '../src/product-page.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SHIPPED = JSON.parse(readFileSync(`${ROOT}assets/cb-fitment-index.json`, 'utf8'));
const INDEX = decodeIndex(SHIPPED);
const PRODUCT_SECTION = readFileSync(`${ROOT}sections/cb-product.liquid`, 'utf8');
const STAGE_SNIPPET = readFileSync(`${ROOT}snippets/cb-car-preview-stage.liquid`, 'utf8');
const PRODUCT_PAGE = readFileSync(`${ROOT}src/product-page.ts`, 'utf8');
const HERO = readFileSync(`${ROOT}sections/cb-hero.liquid`, 'utf8');
const HEADER = readFileSync(`${ROOT}sections/cb-header.liquid`, 'utf8');
const CSS = readFileSync(`${ROOT}assets/cb-storefront.css`, 'utf8');
const PRODUCT_WHY = readFileSync(`${ROOT}snippets/cb-product-why.liquid`, 'utf8');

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

test('the vehicle card photo loads eagerly and every list thumbnail stays lazy', () => {
  // On a 390px phone the Fits Your Vehicle card is above the fold, so its photo
  // must start downloading with the page, not after the layout settles. The
  // header dropdown and the step 3 generation list keep their lazy photos so a
  // list of ten cars does not spend ten CarImages calls before anyone looks.
  const source = readFileSync(`${ROOT}src/car-images.ts`, 'utf8');
  assert.match(source, /createCarThumb\(\s*vehicle: VehicleFitment,\s*key: string,\s*width = 240,\s*eager = false,\s*\)/);
  assert.match(source, /loading: eager \? 'eager' : 'lazy'/);
  assert.match(source, /fetchpriority: 'high'/);
  assert.match(PRODUCT_PAGE, /const PRODUCT_CAR_IMAGE_WIDTH = 640;/);
  assert.match(
    PRODUCT_PAGE,
    /createCarThumb\(view\.vehicle, readCarImagesKey\(\), PRODUCT_CAR_IMAGE_WIDTH, true\)/,
  );
  const eagerCallers = [...PRODUCT_PAGE.matchAll(/createCarThumb\(/g)];
  assert.equal(eagerCallers.length, 1, 'the vehicle card is the only eager photo on a car page');
  const header = readFileSync(`${ROOT}src/header-search.ts`, 'utf8');
  assert.equal(/createCarThumb\([^)]*true\)/.test(header), false, 'search results stay lazy');
  const finder = readFileSync(`${ROOT}src/finder.ts`, 'utf8');
  assert.equal(/createCarThumb\([^)]*true\)/.test(finder), false, 'step 3 thumbnails stay lazy');
});

test('the feature card car photo reuses the 640px vehicle card URL unless a manual override is set', () => {
  const vehicle = INDEX.vehicles.find((entry) => entry.model === 'Hilux');
  assert.ok(vehicle !== undefined);
  const url = featureCarImageUrl(vehicle, 'free-key', false);
  assert.equal(url, vehicleImageUrl(vehicle, 'free-key', 640));
  assert.ok(url !== null);
  assert.equal(url.includes('width=640'), true);
  assert.equal(featureCarImageUrl(vehicle, 'free-key', true), null, 'a manual upload wins');
  assert.equal(featureCarImageUrl(vehicle, '', false), null, 'no key keeps the built-in photo');
  assert.equal(featureCarImageUrl(vehicle, '   ', false), null, 'a blank key keeps the built-in photo');
  assert.match(PRODUCT_PAGE, /return vehicleImageUrl\(vehicle, key, PRODUCT_CAR_IMAGE_WIDTH\);/);
  assert.match(PRODUCT_PAGE, /renderVehicleCard\(view\);\n\s*renderFeatureCarPhoto\(view\);/);
});

test('the feature card marks up the car photo and styles it with tokens', () => {
  assert.match(PRODUCT_WHY, /class="cb-feature-card__media" data-cb-feature-car-media/);
  assert.match(PRODUCT_WHY, /data-cb-feature-car-img/);
  assert.match(
    PRODUCT_WHY,
    /\{% if settings\.feature_photo_australia != blank %\}data-cb-feature-car-custom="true"\{% endif %\}/,
  );
  // Whitespace trimmer tags must never touch the img attributes: with a blank
  // feature_photo_australia, {%- ... -%} glues alt= onto data-cb-feature-car-img
  // and the live selector returns null.
  assert.doesNotMatch(PRODUCT_WHY, /data-cb-feature-car-img\{%-/);
  assert.doesNotMatch(PRODUCT_WHY, /-%}\s*alt=/);
  const attrs = PRODUCT_WHY.slice(PRODUCT_WHY.indexOf('data-cb-feature-car-img'));
  const carImgTag = attrs.slice(0, attrs.indexOf('>') + 1);
  const blankRender = carImgTag.replace(
    /\{% if settings\.feature_photo_australia != blank %\}[\s\S]*?\{% endif %\}/g,
    '',
  );
  assert.match(blankRender, /data-cb-feature-car-img\s+alt="/, 'blank setting keeps attributes separated');
  const customRender = carImgTag.replace(
    /\{% if settings\.feature_photo_australia != blank %\}([\s\S]*?)\{% endif %\}/g,
    '$1',
  );
  assert.match(
    customRender,
    /data-cb-feature-car-img\s+data-cb-feature-car-custom="true"\s+alt="/,
    'custom setting keeps attributes separated',
  );
  const carCss = [...CSS.matchAll(/\.cb-feature-card__media--car[^{]*\{[^}]*\}/g)]
    .map((match) => match[0])
    .join('\n');
  assert.match(carCss, /\.cb-feature-card__media--car \{[^}]*background: var\(--cb-surface\)/);
  assert.match(carCss, /\.cb-feature-card__media--car \{[^}]*border-bottom: 1px solid var\(--cb-border\)/);
  assert.match(carCss, /\.cb-feature-card__media--car img \{[^}]*object-fit: contain/);
  assert.match(carCss, /\.cb-feature-card__media--car img \{[^}]*padding: var\(--cb-space-4\)/);
  assert.equal(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(carCss), false, 'tokens only');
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
// The finder opens the car page
// ---------------------------------------------------------------------------

test('a year that fits one car opens that car page, never a card of its own', () => {
  const hilux = finderChoice(INDEX, { make: 'Toyota', model: 'Hilux', year: 2019 });
  assert.equal(hilux.kind, 'vehicle');
  assert.equal(hilux.vehicle.id, 'toyota-hilux-2015-2026-ute');
  assert.equal(previewPageHref(hilux.vehicle), '/search?car=toyota-hilux-2015-2026-ute');

  // A make and model with a single generation needs no year at all.
  const giulia = finderChoice(INDEX, { make: 'Alfa Romeo', model: 'Giulia', year: null });
  assert.equal(giulia.kind, 'vehicle');
  assert.equal(previewPageHref(giulia.vehicle), '/search?car=alfa-romeo-giulia-2016-2023');
});

test('a year with several bodies leaves the pick to the shopper, newest first', () => {
  const ranger = finderChoice(INDEX, { make: 'Ford', model: 'Ranger', year: 2022 });
  assert.equal(ranger.kind, 'generations', 'four Rangers share 2022, so one is not guessed');
  assert.equal(ranger.vehicles.length, 4);
  assert.equal(
    ranger.vehicles.every((vehicle) => vehicle.yearFrom <= 2022 && vehicle.yearTo >= 2022),
    true,
  );

  const hilux = finderChoice(INDEX, { make: 'Toyota', model: 'Hilux', year: null });
  assert.equal(hilux.kind, 'generations');
  assert.deepEqual(
    hilux.vehicles.map((vehicle) => vehicle.id),
    [
      'toyota-hilux-2015-2026-ute',
      'toyota-hilux-2005-2015-ute',
      'toyota-hilux-1997-2005-ute',
      'toyota-hilux-1989-1997-ute',
    ],
    'the step 3 list runs newest generation first',
  );
});

test('an empty form asks for a make and model, an uncovered car says so', () => {
  assert.equal(finderChoice(INDEX, { make: '', model: '', year: null }).kind, 'needs-choice');
  assert.equal(finderChoice(INDEX, { make: 'Toyota', model: '', year: null }).kind, 'needs-choice');
  assert.equal(finderChoice(INDEX, { make: 'Toyota', model: 'Hilux', year: 1965 }).kind, 'none');
});

test('every generation row is a real car page link and no section draws a result card', () => {
  const finder = readFileSync(`${ROOT}src/finder.ts`, 'utf8');
  assert.match(finder, /class: 'cb-generation'/, 'the row class ships');
  assert.match(
    finder,
    /attrs: \{ href: previewPageHref\(vehicle\), 'data-cb-generation': vehicle\.id \}/,
    'a row carries the car page href, so a tap, a middle-click and a new tab all work',
  );
  assert.doesNotMatch(finder, /data-cb-result|renderResult|cb-kit__/, 'the finder draws no kit of its own');
  assert.equal(
    (finder.match(/window\.location\.assign/g) ?? []).length,
    1,
    'one door to the car page, not one per control',
  );

  for (const path of ['sections/cb-hero.liquid', 'sections/cb-shop-by-make.liquid']) {
    const section = readFileSync(`${ROOT}${path}`, 'utf8');
    assert.doesNotMatch(section, /data-cb-result/, `${path} carries no inline result panel`);
    assert.match(section, /data-cb-year-visual/, `${path} offers the step 3 generation list`);
  }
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

test('narrow phones keep the H1 and its wrappers inside the right edge', () => {
  const rule = (selector) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = new RegExp(`${escaped} \\{([^}]*)\\}`).exec(CSS);
    assert.ok(match !== null, `${selector} has no style`);
    return match[1];
  };
  for (const selector of [
    '.cb-product__head',
    '.cb-product__title',
    '.cb-product__grid',
    '.cb-product__visual',
    '.cb-stage',
  ]) {
    const body = rule(selector);
    assert.match(body, /min-width: 0;/, selector);
    assert.match(body, /max-width: 100%;/, selector);
  }
  assert.match(rule('.cb-product__title'), /overflow-wrap: break-word;/);
  const narrow = /@media \(max-width: 480px\) \{([\s\S]*?)\n\}/.exec(CSS);
  assert.ok(narrow !== null, 'there is no 480px breakpoint');
  assert.match(narrow[1], /\.cb-product__head,[\s\S]*?overflow-wrap: break-word;/);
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

test('a car with a rear wiper offers Front + Rear and never Rear Only, and Spray Wiper is Front Only', () => {
  const vehicle = INDEX.vehicles.find((entry) => entry.rear !== null);
  assert.ok(vehicle !== undefined, 'no car in the index has a rear wiper');
  const view = buildKitView(INDEX, vehicle);
  assert.deepEqual(view.kits.map((kit) => kit.key), ['front', 'front-rear']);
  assert.equal(view.kits.find((kit) => kit.key === 'rear'), undefined, `${vehicle.label} offers Rear Only`);
  const frontAndRear = view.kits.find((kit) => kit.key === 'front-rear');
  assert.ok(frontAndRear !== undefined);
  assert.ok(frontAndRear.aud > 0, 'the Front + Rear kit quotes no price');
  const sprayView = buildKitView(INDEX, vehicle, 'spray');
  assert.deepEqual(sprayView.kits.map((kit) => kit.key), ['front']);
});

test('no kit option is greyed out, so every kit on offer is reachable', () => {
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

// ---------------------------------------------------------------------------
// A phone screen is narrower than every page: no sideways scroll
// ---------------------------------------------------------------------------

test('every box keeps its padding inside its own width', () => {
  assert.match(CSS, /\*,\s*\*::before,\s*\*::after\s*\{\s*box-sizing: border-box;/);
  assert.match(CSS, /html,\s*body\s*\{[^}]*max-width: 100%;[^}]*overflow-x: clip;/);
  assert.match(CSS, /img,\s*svg,[\s\S]{0,120}max-width: 100%;/);
});

test('the comparison table scrolls in its own box instead of widening the page', () => {
  const rule = /\.cb-compare \{([^}]*)\}/.exec(CSS);
  assert.ok(rule !== null, 'the comparison table has no style');
  assert.match(rule[1], /display: block/);
  assert.match(rule[1], /max-width: 100%/);
  assert.match(rule[1], /overflow-x: auto/);
  assert.match(rule[1], /-webkit-overflow-scrolling: touch/);
  assert.doesNotMatch(rule[1], /display: grid/);
});

test('the sizes table scrolls in its own box at every width instead of breaking words', () => {
  const scroller = /\.cb-sizes__scroll \{([^}]*)\}/.exec(CSS);
  assert.ok(scroller !== null, 'the sizes table has no scroll box');
  assert.match(scroller[1], /max-width: 100%/);
  assert.match(scroller[1], /overflow-x: auto/);
  assert.match(scroller[1], /-webkit-overflow-scrolling: touch/);
  assert.match(scroller[1], /overscroll-behavior-x: contain/);
  // A cell holds "Passenger" and a SKU, so it keeps its column and scrolls
  // rather than breaking a header into "Passe / nger".
  const cells = /\.cb-sizes__scroll \.cb-sizes th,\s*\n\s*\.cb-sizes__scroll \.cb-sizes td \{([^}]*)\}/.exec(CSS);
  assert.ok(cells !== null, 'the sizes cells have no wrapping rule');
  assert.match(cells[1], /white-space: nowrap/);
  // The fixed layout that squeezed the columns is gone.
  assert.doesNotMatch(CSS, /\.cb-sizes \{\s*table-layout: fixed;/);
});

test('no auto-fit grid asks for a column wider than 200px without a phone guard', () => {
  const tooWide = [...CSS.matchAll(/repeat\(auto-(?:fit|fill),\s*minmax\((\d+)px,\s*1fr\)\)/g)]
    .filter((match) => Number(match[1]) >= 200)
    .map((match) => match[0]);
  assert.deepEqual(tooWide, [], 'wrap the track in min(Npx, 100%) so a 320px screen fits');
});

test('the phone header keeps menu, logo, search and 99-item cart on one row', () => {
  const block = /@media \(max-width: 749px\) \{([\s\S]*?)\n\}/.exec(CSS);
  assert.ok(block !== null, 'there is no phone breakpoint');
  assert.match(block[1], /\.cb-container \{\s*padding: 0 var\(--cb-space-4\);/);
  assert.match(
    block[1],
    /\.cb-header__inner \{[^}]*grid-template-columns: minmax\(44px, 1fr\) auto minmax\(max-content, 1fr\);/,
  );
  assert.match(block[1], /\.cb-header__inner \{[^}]*gap: var\(--cb-space-2\);/);
  assert.match(block[1], /\.cb-announce__list \{[^}]*gap: var\(--cb-space-1\) var\(--cb-space-3\);/);
});

test('the header shows the real logo and a merchant can replace it', () => {
  const logo = /<img\s[^>]*class="cb-header__logo"[\s\S]*?\n\s*>/.exec(HEADER)?.[0];
  assert.ok(logo !== undefined, 'the header has no logo image');
  assert.match(logo, /'cb-logo\.png' \| asset_url/);
  assert.match(logo, /section\.settings\.logo_image \| image_url/);
  assert.match(logo, /alt="\{\{ shop\.name/);
  assert.ok(existsSync(`${ROOT}assets/cb-logo.png`), 'the logo file is not in assets');
  assert.match(CSS, /\.cb-header__logo \{[^}]*height: 30px;[^}]*max-width: 148px;/);
});

test('the hero photo sits behind a scrim, with the trust strip under the hero', () => {
  const photo = /<img\s[^>]*class="cb-hero__bg"[\s\S]*?\n\s*>/.exec(HERO)?.[0];
  assert.ok(photo !== undefined, 'the hero has no background photo');
  assert.match(photo, /'cb-hero-bg\.jpg' \| asset_url/);
  assert.match(photo, /section\.settings\.hero_image \| image_url/);
  assert.ok(existsSync(`${ROOT}assets/cb-hero-bg.jpg`), 'the hero photo is not in assets');
  assert.match(CSS, /\.cb-hero__bg \{[^}]*z-index: -2;/);
  assert.match(CSS, /\.cb-hero::before \{[^}]*z-index: -1;[^}]*var\(--cb-hero-scrim-mobile\)/);

  const strip = HERO.slice(HERO.indexOf('data-cb-trust-strip'), HERO.indexOf('{% schema %}'));
  assert.ok(HERO.indexOf('data-cb-trust-strip') > HERO.indexOf('</section>'), 'the strip sits below the hero');
  for (const pillar of ['Free Express AU Delivery', '2,505 Australian Cars', '2-Minute Click Install', '12-Month Warranty']) {
    assert.ok(strip.includes(pillar), pillar);
  }
  assert.match(CSS, /\.cb-trust-strip__list \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
});

test('the announcement bar stays one line and a phone drops the third item', () => {
  assert.match(CSS, /\.cb-announce__list \{[^}]*flex-wrap: nowrap;[^}]*white-space: nowrap;/);
  assert.match(CSS, /@media \(max-width: 639px\) \{\s*\.cb-announce__item--wide \{\s*display: none;/);
  assert.match(HEADER, /class="cb-announce__item cb-announce__item--wide">Same-Day Dispatch</);
});

test('the header search starts closed behind an icon and opens as a zero-jump overlay', () => {
  const toggle = /<button[^>]*data-cb-header-search-toggle[^>]*>/.exec(HEADER)?.[0];
  assert.ok(toggle !== undefined, 'the header has no search icon');
  assert.match(toggle, /aria-expanded="false"/);
  assert.match(toggle, /aria-controls="cb-header-search-panel"/);
  assert.match(toggle, /aria-label="[^"]+"/);
  // Hidden in the markup, so nothing shows and then disappears on load.
  assert.match(HEADER, /<div[^>]*id="cb-header-search-panel"[^>]*data-cb-header-search-panel[^>]*\shidden>/);
  const panel = HEADER.slice(HEADER.indexOf('data-cb-header-search-panel'));
  assert.match(panel, /cb-header__searchbox/, 'input and results share one relative wrapper');
  assert.match(panel, /data-cb-header-input/, 'the search box lives inside the panel');
  assert.match(panel, /data-cb-header-results/, 'the dropdown lives inside the panel');
  assert.match(panel, /<button[^>]*type="button"[^>]*data-cb-header-search-close/);
  assert.match(CSS, /\.cb-header__searchpanel\[hidden\],/);
  assert.match(CSS, /\.cb-header__searchpanel \{[^}]*position: absolute;[^}]*top: 100%;/);
  // One focus ring: the box draws it natively, the input inside does not add a second.
  assert.match(CSS, /\.cb-header__search:focus-within \{[^}]*outline: 2px solid var\(--cb-blue-focus\);/);
  assert.match(CSS, /\.cb-header__search-input:focus-visible \{[^}]*box-shadow: none;/);
});

test('the search icon opens before the fitment index loads and focuses the box in the same tap', () => {
  const header = readFileSync(`${ROOT}src/header-search.ts`, 'utf8');
  const entry = readFileSync(`${ROOT}src/index.ts`, 'utf8');
  const boot = entry.slice(entry.indexOf('export function boot'));
  assert.ok(
    boot.indexOf('mountHeaderSearchToggle()') < boot.indexOf('loadIndex()'),
    'the icon waits for the fitment index',
  );
  const mount = header.slice(header.indexOf('export function mountHeaderSearchToggle'));
  assert.match(mount, /setAttribute\('aria-expanded', String\(open\)\)/);
  assert.match(mount, /if \(open\) \{\s*input\.focus\(\);/);
  assert.match(mount, /event\.key === 'Escape'/);
  assert.doesNotMatch(mount, /setTimeout|requestAnimationFrame/, 'a delayed focus keeps the phone keyboard down');
});

test('the hero picker is three bare dropdowns and the yellow button, nothing in between', () => {
  const finder = HERO.slice(HERO.indexOf('data-cb-finder-form'), HERO.indexOf('</form>'));
  const labels = finder.match(/<span class="cb-field__label[^"]*">/g) ?? [];
  assert.equal(labels.length, 3, 'make, model and year');
  for (const label of labels) {
    assert.match(label, /cb-visually-hidden/, 'screen readers keep the label, the eye does not need it');
  }
  assert.doesNotMatch(HERO, /data-cb-search/, 'the header icon is the one free-text search');
  assert.match(finder, /data-cb-year-visual[\s\S]*cb-finder__submit/, 'step 3 photos sit above Find My Blades');
  assert.match(HERO, /class="cb-hero__guarantee"/);
  // Chips and status must stay inside the finder root, or they stop filling the dropdowns.
  const root = HERO.slice(HERO.indexOf('data-cb-finder '));
  assert.match(root, /data-cb-chip/);
  assert.match(root, /data-cb-status/);
  assert.ok(root.indexOf('cb-hero__guarantee') < root.indexOf('cb-finder__chips'), 'chips sit under the guarantee');
});

test('a one-column hero hides the lede, proof list and card title', () => {
  const block = /@media \(max-width: 1024px\) \{([\s\S]*?)\n\}/.exec(CSS);
  assert.ok(block !== null, 'there is no one-column breakpoint');
  for (const selector of [
    '.cb-hero__lede',
    '.cb-hero__proof',
    '.cb-finder-card--hero .cb-finder-card__title',
    '.cb-finder-card--hero .cb-finder-card__sub',
  ]) {
    assert.match(block[1], new RegExp(`${selector.replace(/[.]/g, '\\.')},?\\s[^}]*display: none;`), selector);
  }
  assert.doesNotMatch(HERO, /cb-hero__eyebrow/);
  assert.match(block[1], /\.cb-hero__quick \{[^}]*display: flex;/);
  assert.match(HERO, /href="#how-to-fit"/);
  assert.match(readFileSync(`${ROOT}sections/cb-install-steps.liquid`, 'utf8'), /id="how-to-fit"/);
});

test('a 375px phone keeps a narrower car thumbnail beside a wrapping title', () => {
  const block = /@media \(max-width: 480px\) \{([\s\S]*?)\n\}/.exec(CSS);
  assert.ok(block !== null, 'there is no 480px breakpoint');
  assert.match(block[1], /\.cb-vehicle-card \{[^}]*grid-template-columns: 84px minmax\(0, 1fr\);/);
});

// ---------------------------------------------------------------------------
// Blade drawing: a front-only car shows no Rear row
// ---------------------------------------------------------------------------

test('the default Front only stage hides the rear row in the blade drawing', () => {
  const rearTag = /<g data-cb-diagram-row="rear"[^>]*>/.exec(STAGE_SNIPPET)?.[0];
  assert.ok(rearTag !== undefined, 'the drawing has no rear row');
  assert.match(rearTag, / hidden>$/);
  // The SSR default matches the Front only pill: two front rows, no rear row.
  assert.match(STAGE_SNIPPET, /assign diagram_viewbox = '0 0 300 105'/);
  assert.match(STAGE_SNIPPET, /viewBox="\{\{ diagram_viewbox \}\}"/);
  for (const path of STAGE_SNIPPET.match(/ d="M [^"]+"/g) ?? []) {
    assert.match(path, / Q 150 /, 'the SSR blade drawing must be centred');
  }
  // An SVG group ignores the HTML hidden attribute, so the stylesheet hides it too.
  assert.match(CSS, /\[data-cb-diagram-row\]\[hidden\] \{\s*display: none;/);
});

test('the car page hides or shows the rear row from the vehicle it resolved', () => {
  const diagram = functionBody(PRODUCT_PAGE, 'renderDiagram');
  assert.match(diagram, /group\.setAttribute\('hidden', ''\);/);
  assert.match(diagram, /group\.style\.display = 'none';/);
  assert.match(diagram, /group\.style\.display = '';/);
  assert.match(diagram, /viewBox/);
  assert.match(PRODUCT_PAGE, /DIAGRAM_VIEWBOX_FRONT_ONLY = '0 0 300 105'/);
  assert.match(PRODUCT_PAGE, /DIAGRAM_VIEWBOX_WITH_REAR = '0 0 300 150'/);
});

test('the blade diagram draws curved beam blades with no bar-chart caption', () => {
  assert.match(STAGE_SNIPPET, /data-cb-diagram-beam="driver"/);
  assert.match(STAGE_SNIPPET, /data-cb-diagram-edge="driver"/);
  assert.match(STAGE_SNIPPET, /data-cb-diagram-clip="driver"/);
  assert.doesNotMatch(STAGE_SNIPPET, /cb-stage__caption/);
  assert.doesNotMatch(PRODUCT_SECTION, /cb-seal|cb-trust-box/);
  const searchTemplate = JSON.parse(readFileSync(`${ROOT}templates/search.json`, 'utf8'));
  assert.equal(Object.hasOwn(searchTemplate.sections, 'cb-faq'), false, 'search template drops duplicate FAQ');
});

test('the product visual stacks the full-width stage above a horizontal thumbnail row on mobile and desktop', () => {
  const visual = /\.cb-product__visual \{([^}]*)\}/.exec(CSS);
  assert.ok(visual !== null, 'the visual column has no style');
  assert.match(visual[1], /grid-template-columns: minmax\(0, 1fr\);/);
  const thumbs = /\.cb-stage__thumbs \{([^}]*)\}/.exec(CSS);
  assert.ok(thumbs !== null, 'the thumbnail row has no style');
  assert.match(thumbs[1], /grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/);
  const block = /@media \(max-width: 1024px\) \{([\s\S]*?)\n\}/.exec(CSS);
  assert.ok(block !== null, 'there is no 1024px breakpoint');
  assert.match(block[1], /\.cb-product__buy \{\s*display: contents;/);
  assert.match(block[1], /\.cb-product__intro \{[^}]*order: 1;/);
  assert.match(block[1], /\.cb-product__visual \{[^}]*order: 2;[^}]*grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(block[1], /\.cb-stage__thumbs \{[^}]*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/);
  assert.match(block[1], /\.cb-product__purchase \{[^}]*order: 3;/);
});

test('the Hilux the live run opens is front only, the CX-5 has a rear wiper', () => {
  const hilux = INDEX.vehicles.find((entry) => entry.id === 'toyota-hilux-2015-2026-ute');
  const cx5 = INDEX.vehicles.find((entry) => entry.id === 'mazda-cx-5-2017-2026-kf');
  assert.ok(hilux !== undefined, 'the front-only car the live run opens is gone');
  assert.ok(cx5 !== undefined, 'the rear-wiper car the live run opens is gone');
  assert.equal(hilux.rear, null);
  assert.notEqual(cx5.rear, null);
});
