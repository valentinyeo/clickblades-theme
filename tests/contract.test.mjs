/**
 * Markup contract tests.
 *
 * The compiled script and the Liquid markup only meet at `data-cb-*` attributes,
 * and nothing catches a typo at build time. These tests fail when the script
 * waits for an attribute the theme never renders, when a JSON template points at
 * a section that does not exist, or when a section ships without a schema.
 */

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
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
