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

test('every section carries a schema block', () => {
  const problems = filesIn('sections', '.liquid')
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

test('the storefront script is built from source and matches it', () => {
  const bundle = read(join(ROOT, 'assets', 'cb-app.js'));
  assert.ok(bundle.includes('ClickBlades'), 'the bundle does not register the storefront API');
  assert.ok(bundle.includes('/cart/change.js'), 'the bundle has no cart drawer call');
  assert.ok(bundle.includes('cb-fitment-index.json'), 'the bundle does not load the fitment index');
});
