/**
 * Markup contract tests.
 *
 * The compiled script and the Liquid markup only meet at `data-cb-*` attributes,
 * and nothing catches a typo at build time. These tests fail when the script
 * waits for an attribute the theme never renders, when a JSON template points at
 * a section that does not exist, or when a section ships without a schema.
 */

import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { EXPECTED } from '../scripts/build-catalog.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MARKUP_DIRS = ['sections', 'snippets', 'layout'];

function filesIn(dir, extension) {
  return readdirSync(join(ROOT, dir))
    .filter((name) => name.endsWith(extension))
    .sort()
    .map((name) => join(ROOT, dir, name));
}

function read(file) {
  return readFileSync(file, 'utf8');
}

const LIQUID = MARKUP_DIRS.flatMap((dir) => filesIn(dir, '.liquid')).map((file) => ({
  path: file,
  text: read(file),
}));
const SOURCE = filesIn('src', '.ts').map((file) => ({ path: file, text: read(file) }));

test('every data attribute the script waits for is rendered somewhere', () => {
  const markup = LIQUID.map((file) => file.text).join('\n');
  const source = SOURCE.map((file) => file.text).join('\n');
  const missing = [];

  for (const file of SOURCE) {
    for (const match of file.text.matchAll(/\[(data-cb-[a-z-]+)/g)) {
      const attribute = match[1];
      const rendered = markup.includes(attribute);
      const created = source.includes(`'${attribute}'`);
      if (!rendered && !created) {
        missing.push(`${attribute} (used in ${file.path.slice(ROOT.length)})`);
      }
    }
  }

  assert.deepEqual(missing, []);
});

test('every JSON template points at a section that exists', () => {
  const sections = new Set(
    readdirSync(join(ROOT, 'sections'))
      .filter((name) => name.endsWith('.liquid'))
      .map((name) => name.replace('.liquid', '')),
  );
  const problems = [];

  for (const file of filesIn('templates', '.json')) {
    const template = JSON.parse(read(file));
    for (const section of Object.values(template.sections ?? {})) {
      const type = section.type;
      if (!sections.has(type)) {
        problems.push(`${file.slice(ROOT.length)} points at missing section ${type}`);
      }
    }
  }

  for (const group of ['header-group.json', 'footer-group.json']) {
    const layout = JSON.parse(read(join(ROOT, 'sections', group)));
    for (const section of Object.values(layout.sections ?? {})) {
      if (!sections.has(section.type)) {
        problems.push(`${group} points at missing section ${section.type}`);
      }
    }
  }

  assert.deepEqual(problems, []);
});

test('every section carries a schema block', () => {  const problems = filesIn('sections', '.liquid')
    .filter((file) => !read(file).includes('{% schema %}'))
    .map((file) => file.slice(ROOT.length));
  assert.deepEqual(problems, []);
});

test('no Liquid file carries an inline script with logic', () => {
  const problems = [];
  for (const file of LIQUID) {
    for (const match of file.text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
      const attributes = match[1] ?? '';
      const allowed = /type\s*=\s*["']application\/(?:json|ld\+json)["']/.test(attributes);
      const external = /\bsrc\s*=/.test(attributes);
      if (!allowed && !external) {
        problems.push(`${file.path.slice(ROOT.length)}: inline script`);
      }
    }
  }
  assert.deepEqual(problems, []);
});

test('no page claims a review count or a star average we cannot prove', () => {
  const patterns = [
    /\b\d\.\d\s*(?:\/|out of)\s*5\b/i,
    /\b\d[\d,]*\s+verified\s+(?:orders|customers|reviews|buyers)\b/i,
    /\b\d[\d,]*\s+(?:five|5)[- ]star\s+reviews\b/i,
  ];
  const problems = [];
  for (const file of LIQUID) {
    for (const pattern of patterns) {
      if (pattern.test(file.text)) {
        problems.push(`${file.path.slice(ROOT.length)}: ${pattern.source}`);
      }
    }
  }
  assert.deepEqual(problems, [], 'invented review numbers break Australian Consumer Law');
});

test('the storefront script is built from source and matches it', () => {
  const bundle = read(join(ROOT, 'assets', 'cb-app.js'));
  assert.ok(bundle.includes('ClickBlades'), 'the bundle does not register the storefront API');
  assert.ok(bundle.includes('/cart/change.js'), 'the bundle has no cart drawer call');
  assert.ok(bundle.includes('cb-fitment-index-url'), 'the bundle does not read the index URL meta tag');
  assert.equal(
    bundle.includes('/assets/'),
    false,
    'the bundle carries a hand-written /assets/ URL instead of the asset_url Shopify publishes',
  );
});

test('the layout publishes the fitment index through asset_url and nothing guesses the path', () => {
  const layout = read(join(ROOT, 'layout', 'theme.liquid'));
  const tag = /<meta\s+name="cb-fitment-index-url"\s+content="\{\{\s*'cb-fitment-index\.json'\s*\|\s*asset_url\s*\}\}">/;
  assert.ok(tag.test(layout), 'layout/theme.liquid does not build the index URL with asset_url');

  const guessed = SOURCE.filter((file) => /['"`]\/assets\//.test(file.text)).map((file) =>
    file.path.slice(ROOT.length),
  );
  assert.deepEqual(guessed, [], 'source still hardcodes an /assets/ URL');
});

test('every vehicle count the shop shows is the count the index actually holds', () => {
  const claims = [];
  for (const file of LIQUID) {
    for (const match of file.text.matchAll(/([\d][\d,]*)\s+(?:[A-Za-z]+\s+){0,2}(?:vehicles|fitments)\b/gi)) {
      claims.push({ file: file.path.slice(ROOT.length), number: match[1], text: match[0] });
    }
  }
  assert.ok(claims.length > 0, 'expected at least one vehicle count in the markup');
  const expected = EXPECTED.vehicles.toLocaleString('en-AU');
  const wrong = claims.filter((claim) => claim.number !== expected);
  assert.deepEqual(wrong, [], `a section claims a vehicle count other than ${expected}`);
});

function schemaOf(name) {
  const text = read(join(ROOT, 'sections', name));
  const match = /\{%\s*schema\s*%\}([\s\S]*?)\{%\s*endschema\s*%\}/.exec(text);
  assert.ok(match !== null, `sections/${name} has no schema block`);
  return JSON.parse(match[1]);
}

test('the home story ships three real photos, each replaceable in the Theme Editor', () => {
  const section = read(join(ROOT, 'sections', 'cb-au-conditions.liquid'));
  for (const photo of ['cb-shoot-rain-clear.jpg', 'cb-shoot-beam-macro.jpg', 'cb-shoot-kit-flatlay.jpg']) {
    assert.ok(section.includes(`'${photo}' | asset_url`), `${photo} is not served through asset_url`);
    assert.ok(statSync(join(ROOT, 'assets', photo)).size > 0, `assets/${photo} is empty`);
  }
  const settings = schemaOf('cb-au-conditions.liquid').settings;
  for (const id of ['photo_1', 'photo_2', 'photo_3']) {
    assert.equal(settings.find((setting) => setting.id === id)?.type, 'image_picker', id);
    assert.ok(section.includes(`section.settings.${id} | image_url`), `${id} is never drawn`);
  }
});

test('every theme asset a section or snippet names through asset_url is in assets/', () => {
  const missing = [];
  for (const file of LIQUID) {
    for (const match of file.text.matchAll(/'([\w-]+\.(?:png|jpe?g))'/g)) {
      if (!existsSync(join(ROOT, 'assets', match[1]))) {
        missing.push(`${file.path.slice(ROOT.length)}: ${match[1]}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test('the rain slider is a labelled range input that the storefront script mounts', () => {
  const section = read(join(ROOT, 'sections', 'cb-au-conditions.liquid'));
  assert.match(section, /data-cb-rain-slider/);
  const range = /<input\b[^>]*data-cb-rain-range[^>]*>/.exec(section)?.[0] ?? '';
  assert.match(range, /type="range"/);
  assert.match(range, /min="10" max="90" value="54"/);
  assert.match(range, /aria-label="[^"]+"/);

  const entry = read(join(ROOT, 'src', 'index.ts'));
  assert.match(entry, /import \{ mountRainSlider \} from '\.\/rain-slider\.ts';/);
  assert.match(entry, /^\s*mountRainSlider\(\);/m);
  const bundle = read(join(ROOT, 'assets', 'cb-app.js'));
  assert.ok(bundle.includes('--cb-wipe-pos'), 'the bundle does not move the wipe');
});

test('sample reviews are labelled as samples and give way to a review app', () => {
  const section = read(join(ROOT, 'sections', 'cb-reviews.liquid'));
  const setting = schemaOf('cb-reviews.liquid').settings.find((entry) => entry.id === 'show_sample_reviews');
  assert.equal(setting?.type, 'checkbox');
  assert.equal(setting?.default, true);

  const appAt = section.indexOf('{%- if section.blocks.size > 0 -%}');
  const sampleAt = section.indexOf('{%- elsif section.settings.show_sample_reviews -%}');
  assert.ok(appAt >= 0 && sampleAt > appAt, 'app reviews must win over the sample layout');
  const sample = section.slice(sampleAt, section.indexOf('{%- endif -%}', sampleAt));
  assert.match(sample, /data-cb-home-reviews/);
  assert.match(sample, /Sample review layout/);
  const cards = sample.split('<article').slice(1);
  assert.equal(cards.length, 3);
  for (const card of cards) {
    assert.match(card, />Sample</, 'a sample card reads as a real customer review');
  }
});

test('editorial split styles stay scoped under .cb-editorial and never touch delivery safety', () => {
  const css = read(join(ROOT, 'assets', 'cb-storefront.css'));
  const start = css.indexOf('/* Homepage editorial photo splits */');
  assert.ok(start >= 0, 'editorial split styles are missing');
  const end = css.indexOf('/* Rain wiper before/after slider', start);
  assert.ok(end > start, 'editorial split section is not closed');
  const editorial = css.slice(start, end);
  for (const match of editorial.matchAll(/([^{}]+)\{/g)) {
    const selectors = match[1]
      .split(',')
      .map((selector) => selector.trim())
      .filter(Boolean);
    for (const selector of selectors) {
      if (selector.startsWith('/*') || selector.startsWith('@')) continue;
      assert.match(
        selector,
        /^\.cb-editorial\b|^\.cb-editorial-stack\b/,
        `unscoped editorial selector: ${selector}`,
      );
    }
  }
});

test('the car page reviews band is labelled as a sample and gives way to a review app', () => {
  const section = read(join(ROOT, 'sections', 'cb-product.liquid'));
  assert.ok(section.split('\n').length <= 300, 'sections/cb-product.liquid is over the 300-line cap');
  assert.match(
    section,
    /render 'cb-product-reviews', blocks: section\.blocks, show_sample_reviews: section\.settings\.show_sample_reviews/,
  );
  const setting = schemaOf('cb-product.liquid').settings.find((entry) => entry.id === 'show_sample_reviews');
  assert.equal(setting?.type, 'checkbox');
  assert.equal(setting?.default, true);

  const snippet = read(join(ROOT, 'snippets', 'cb-product-reviews.liquid'));
  const appAt = snippet.indexOf('{%- if blocks.size > 0 -%}');
  const sampleAt = snippet.indexOf('{%- elsif show_sample_reviews -%}');
  assert.ok(appAt >= 0 && sampleAt > appAt, 'app reviews must win over the sample layout');
  const app = snippet.slice(appAt, sampleAt);
  const sample = snippet.slice(sampleAt);
  assert.match(app, /render block/);
  assert.doesNotMatch(app, /cb-stars|Sample/);
  for (const branch of [app, sample]) {
    assert.match(branch, /id="cb-product-reviews" data-cb-product-reviews/);
  }
  assert.match(sample, /Sample review layout · connects to Judge\.me \/ Loox/);
  const cards = sample.split('<article').slice(1);
  assert.equal(cards.length, 3);
  for (const card of cards) {
    assert.match(card, />Sample</, 'a sample card reads as a real customer review');
  }
});

test('the rating link beside the price never shows stars without the word Sample', () => {
  const link = read(join(ROOT, 'snippets', 'cb-buy-reviews-link.liquid'));
  const anchors = link.match(/<a\b[\s\S]*?<\/a>/g) ?? [];
  assert.equal(anchors.length, 2);
  for (const anchor of anchors) {
    assert.match(anchor, /href="#cb-product-reviews"/);
    if (anchor.includes('cb-stars')) {
      assert.match(anchor, /Sample reviews<\/a>/);
    }
  }
});

test('the sticky Add to cart bar is rendered hidden, wired by the script and behind the open cart', () => {
  const section = read(join(ROOT, 'sections', 'cb-product.liquid'));
  assert.match(section, /render 'cb-sticky-atc'/);
  assert.match(section, /render 'cb-buy-trust'/);
  const bar = read(join(ROOT, 'snippets', 'cb-sticky-atc.liquid'));
  assert.match(bar, /data-cb-sticky-atc hidden>/);
  const source = read(join(ROOT, 'src', 'product-page.ts'));
  const bundle = read(join(ROOT, 'assets', 'cb-app.js'));
  for (const hook of ['data-cb-sticky-atc', 'data-cb-sticky-price', 'data-cb-sticky-label', 'data-cb-sticky-add']) {
    assert.ok(bar.includes(hook), `the bar does not render ${hook}`);
    assert.ok(source.includes(`[${hook}]`), `src/product-page.ts never reads ${hook}`);
    assert.ok(bundle.includes(`[${hook}]`), `assets/cb-app.js never reads ${hook}`);
  }
  // Keep the sticky bar below the header (20) and cart drawer (30), and remove
  // it while the cart drawer is open so it cannot steal focus or flash on close.
  const css = read(join(ROOT, 'assets', 'cb-storefront.css'));
  assert.match(css, /\.cb-sticky-atc \{[\s\S]*?z-index: 18;/);
  assert.match(css, /\.cb-drawer-open \.cb-sticky-atc \{\s*display: none;/);
  assert.match(source, /addButtonAbove && currentStock\.available/);
  assert.match(source, /BLADE_STYLE_LABELS\.spray/);
});

test('storefront markup and templates never copy competitor brand names or slogans', () => {
  const banned = [
    /\bwipertech\b/i,
    /put it off for so long/i,
    /eliminate streaks,\s*smears,\s*and chatter/i,
    /see the road clearly in torrential rain/i,
  ];
  const targets = [
    ...LIQUID,
    ...filesIn('templates', '.json').map((file) => ({ path: file, text: read(file) })),
  ];
  for (const { path, text } of targets) {
    for (const pattern of banned) {
      assert.doesNotMatch(text, pattern, `${path} reuses competitor brand or copy (${pattern})`);
    }
  }
});

function cssRule(css, selector) {
  const at = css.search(new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:,[^{]*)? \\{`));
  assert.ok(at >= 0, `${selector} has no style`);
  return css.slice(at, css.indexOf('}', at));
}

test('the theme loads Poppins in two weights and the stylesheet uses no third', () => {
  const layout = read(join(ROOT, 'layout', 'theme.liquid'));
  const families = [...layout.matchAll(/family=([^&"]+)/g)].map((match) => match[1]);
  assert.deepEqual(families, ['Poppins:wght@400;600']);
  const css = read(join(ROOT, 'assets', 'cb-storefront.css'));
  const weights = new Set([...css.matchAll(/font-weight:\s*([^;]+);/g)].map((match) => match[1]));
  assert.deepEqual([...weights].sort(), ['400', '600']);
});

test('every icon in the shared set is a 24px outline with one 1.5 stroke', () => {
  const icons = read(join(ROOT, 'snippets', 'cb-icon.liquid'));
  assert.ok(icons.includes('viewBox="0 0 24 24"'));
  const strokes = [...icons.matchAll(/stroke-width="([^"]+)"/g)].map((match) => match[1]);
  assert.ok(strokes.length > 0);
  assert.ok(strokes.every((width) => width === '1.5'), `mixed strokes: ${strokes.join(', ')}`);
  assert.doesNotMatch(icons, /fill="(?!none")/, 'an icon is filled instead of outlined');
});

test('floating bars are glass without a drop shadow and the buy button is solid yellow', () => {
  const css = read(join(ROOT, 'assets', 'cb-storefront.css'));
  // The header glass sits on ::before, so the search results inside the header
  // can still blur the page behind them.
  for (const selector of [
    '.cb-header::before',
    '.cb-header__results',
    '.cb-sticky-atc',
    '.cb-drawer__panel',
    '.cb-modal',
  ]) {
    const rule = cssRule(css, selector);
    assert.match(rule, /\n  backdrop-filter: var\(--cb-glass-blur\);/, selector);
    assert.match(rule, /background: var\(--cb-glass-bg\);/, selector);
    assert.match(rule, /box-shadow: var\(--cb-glass-specular\);/, selector);
  }
  assert.doesNotMatch(cssRule(css, '.cb-header'), /box-shadow/);
  const primary = cssRule(css, '.cb-btn--primary');
  assert.match(primary, /background: var\(--cb-yellow\);/);
  assert.doesNotMatch(css, /gradient\(/, 'only the hero scrim tokens may draw a gradient');
});

test('the home page folds the 82 makes away behind a native disclosure', () => {
  const section = read(join(ROOT, 'sections', 'cb-makes-grid.liquid'));
  const disclosure = /<details class="cb-makes__disclosure">([\s\S]*?)<\/details>/.exec(section);
  assert.ok(disclosure !== null, 'the makes grid is not inside a closed details element');
  assert.match(disclosure[1], /<summary class="cb-makes__toggle">\s*Browse all 82 Australian makes/);
  assert.match(disclosure[1], /data-cb-makes-list/);
});

test('a connected review app gets the full row on the home page and the car page', () => {
  for (const path of ['sections/cb-reviews.liquid', 'snippets/cb-product-reviews.liquid']) {
    const text = read(join(ROOT, path));
    const app = text.slice(0, text.indexOf('{%- elsif'));
    assert.match(app, /class="cb-app-reviews"/, path);
    assert.match(app, /block\.shopify_attributes/, path);
    assert.doesNotMatch(app, /cb-cards--four/, path);
  }
  const css = read(join(ROOT, 'assets', 'cb-storefront.css'));
  assert.match(cssRule(css, '.cb-app-reviews'), /grid-template-columns: minmax\(0, 1fr\);/);
});

test('the car page shows four real photo cards and names the vehicle in the navy banner', () => {
  const section = read(join(ROOT, 'sections', 'cb-product.liquid'));
  assert.match(section, /render 'cb-product-showcase', vehicle_name: vehicle_name/);
  const showcase = read(join(ROOT, 'snippets', 'cb-product-showcase.liquid'));
  const photos = [...showcase.matchAll(/photo: '([^']+)'/g)].map((match) => match[1]);
  assert.deepEqual(photos, [
    'cb-ugc-install-jhook.jpg',
    'cb-ugc-install-pushbutton.jpg',
    'cb-ugc-before-after.jpg',
    'cb-ugc-unboxing.jpg',
  ]);
  assert.match(showcase, /<span data-cb-vehicle-name>\{\{\s*vehicle_name \| default: 'selected vehicle' \| escape\s*\}\}<\/span>/);
  // The script wires only the first data-cb-video-open, so a second one is dead.
  assert.doesNotMatch(showcase, /<[^>]*data-cb-video-open/);
  const video = read(join(ROOT, 'sections', 'cb-home-video.liquid'));
  assert.match(showcase, /routes\.root_url \}\}#watch-fit-video/);
  assert.match(video, /id="watch-fit-video"/);
});

test('the shop opts out of dark mode and keeps the header white behind the logo', () => {
  const layout = read(join(ROOT, 'layout', 'theme.liquid'));
  // Browsers obey the first color-scheme tag, so a second one could undo it.
  const schemes = [...layout.matchAll(/<meta name="color-scheme" content="([^"]*)">/g)].map((match) => match[1]);
  assert.deepEqual(schemes, ['light only']);
  const tokens = read(join(ROOT, 'assets', 'clickblades-tokens.css'));
  assert.match(cssRule(tokens, ':root'), /\n  color-scheme: only light;/);
  assert.match(tokens, /--cb-surface: #ffffff;/);
  const css = read(join(ROOT, 'assets', 'cb-storefront.css'));
  assert.match(cssRule(css, '.cb-header'), /\n  background-color: var\(--cb-surface\);/);
});

test('the blade and both car photos open in the photo zoom', () => {
  const layout = read(join(ROOT, 'layout', 'theme.liquid'));
  assert.match(layout, /<script src="\{\{ 'cb-zoom\.js' \| asset_url \}\}" defer><\/script>/);
  const script = read(join(ROOT, 'assets', 'cb-zoom.js'));
  assert.ok(script.includes("querySelectorAll('[data-cb-zoom]')"), 'cb-zoom.js never reads data-cb-zoom');
  assert.match(script, /showModal\(\)/);

  const hosts = [
    ['snippets/cb-car-preview-stage.liquid', /data-cb-kit-image data-cb-zoom="blade"/],
    ['sections/cb-product.liquid', /data-cb-car-thumb data-cb-zoom="car"/],
    ['snippets/cb-product-showcase.liquid', /cb-vehicle-banner__car" data-cb-feature-car-media data-cb-zoom="car"/],
  ];
  for (const [file, host] of hosts) {
    assert.match(read(join(ROOT, file)), host, `${file} has no zoom host`);
  }
});
