/**
 * Spray Wiper, 3D blade viewer and contact form tests.
 *
 * These three surfaces are what a shopper meets after the kit page: the blade
 * style they pick, the 3D blade they turn around, and the request they send
 * when their car is not open for online ordering. The pure helpers are checked
 * directly, and the markup is checked for the hooks the browser bundle drives,
 * so a refactor that drops a hook fails here instead of on the live shop.
 */

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { blade3dVariant, NO_BLADE_3D_URLS, parseBlade3dUrls, selectBlade3dUrl } from '../src/blade-3d.ts';
import { readContactPrefill } from '../src/contact.ts';
import {
  BLADE_STYLE_LABELS,
  KIT_PILL_LABELS,
  kitPillText,
  parseBladeStyle,
  pickSlipStyleLine,
} from '../src/kit.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function read(path) {
  return readFileSync(join(ROOT, path), 'utf8');
}

const URLS = {
  standard: 'https://cdn.shopify.com/blade-standard.glb',
  spray: 'https://cdn.shopify.com/blade-spray.glb',
  rear: 'https://cdn.shopify.com/blade-rear.glb',
};

// ---------------------------------------------------------------------------
// Blade style
// ---------------------------------------------------------------------------

test('a blade style reads from the URL, defaulting to the standard beam', () => {
  assert.equal(parseBladeStyle('spray'), 'spray');
  assert.equal(parseBladeStyle(' Spray '), 'spray');
  assert.equal(parseBladeStyle('standard'), 'standard');
  assert.equal(parseBladeStyle(''), 'standard');
  assert.equal(parseBladeStyle(null), 'standard');
  assert.equal(parseBladeStyle(undefined), 'standard');
});

test('the stage pill names the blade family before the kit', () => {
  assert.equal(kitPillText('front', 'spray'), 'Spray Wiper · front only kit');
  assert.equal(kitPillText('front-rear', 'spray'), 'Spray Wiper · front + rear kit');
  for (const key of ['front', 'front-rear', 'rear']) {
    assert.equal(kitPillText(key, 'standard'), KIT_PILL_LABELS[key]);
  }
});

test('the pick slip carries the blade style the shopper chose', () => {
  assert.equal(pickSlipStyleLine('spray'), 'Blade style: Spray Wiper');
  assert.equal(pickSlipStyleLine('standard'), `Blade style: ${BLADE_STYLE_LABELS.standard}`);
});

// ---------------------------------------------------------------------------
// 3D viewer
// ---------------------------------------------------------------------------

test('the three optional model URLs are read from meta tags and trimmed', () => {
  const urls = parseBlade3dUrls((name) =>
    name === 'cb-blade-3d-spray' ? '  https://cdn.shopify.com/blade-spray.glb ' : null,
  );
  assert.equal(urls.spray, 'https://cdn.shopify.com/blade-spray.glb');
  assert.equal(urls.standard, '');
  assert.equal(urls.rear, '');
});

test('the viewer picks the model the shopper is looking at', () => {
  assert.equal(selectBlade3dUrl(URLS, { style: 'standard', kitKey: 'front' }), URLS.standard);
  assert.equal(selectBlade3dUrl(URLS, { style: 'spray', kitKey: 'front' }), URLS.spray);
  assert.equal(selectBlade3dUrl(URLS, { style: 'standard', kitKey: 'rear' }), URLS.rear);
  // A rear kit wins over the blade style: a rear blade is what the stage shows.
  assert.equal(selectBlade3dUrl(URLS, { style: 'spray', kitKey: 'rear' }), URLS.rear);
});

test('a missing model falls back to the standard beam, never to a blank viewer', () => {
  const onlyStandard = { ...NO_BLADE_3D_URLS, standard: URLS.standard };
  assert.equal(selectBlade3dUrl(onlyStandard, { style: 'spray', kitKey: 'front' }), URLS.standard);
  assert.equal(selectBlade3dUrl(onlyStandard, { style: 'standard', kitKey: 'rear' }), URLS.standard);
  assert.equal(selectBlade3dUrl(NO_BLADE_3D_URLS, { style: 'spray', kitKey: 'front' }), null);
});

test('the drawn blade names the variant the choice asks for', () => {
  assert.equal(blade3dVariant({ style: 'standard', kitKey: 'front' }), 'standard');
  assert.equal(blade3dVariant({ style: 'spray', kitKey: 'front-rear' }), 'spray');
  assert.equal(blade3dVariant({ style: 'spray', kitKey: 'rear' }), 'rear');
});

// ---------------------------------------------------------------------------
// Contact form prefill
// ---------------------------------------------------------------------------

test('a contact link carries the vehicle and the blade style into the form', () => {
  const prefill = readContactPrefill('?contact=1&vehicle=Toyota%20Hilux%202015-2026&style=spray');
  assert.equal(prefill.requested, true);
  assert.equal(prefill.vehicle, 'Toyota Hilux 2015-2026');
  assert.equal(prefill.style, 'spray');
});

test('a bare contact page keeps the form visible and the vehicle empty', () => {
  const prefill = readContactPrefill('');
  assert.equal(prefill.requested, false);
  assert.equal(prefill.vehicle, '');
  assert.equal(prefill.style, 'standard');
});

test('the search fallback only unhides when contact=1 is asked for', () => {
  assert.equal(readContactPrefill('?contact=true').requested, true);
  assert.equal(readContactPrefill('?contact=0').requested, false);
  assert.equal(readContactPrefill('?vehicle=Hilux').requested, false);
});

// ---------------------------------------------------------------------------
// Markup the bundle drives
// ---------------------------------------------------------------------------

test('the blade stage offers the 3D view beside the kit preview and the video', () => {
  const stage = read('snippets/cb-car-preview-stage.liquid');
  assert.match(stage, /data-cb-stage-view="kit"/);
  assert.match(stage, /data-cb-video-open/);
  assert.match(stage, /data-cb-stage-view="3d"/);
  assert.match(stage, /3D Blade View/);
  assert.match(stage, /data-cb-blade-3d-panel/);
  assert.match(stage, /<div data-cb-blade-3d><\/div>/);
});

test('the product buy box carries the blade style toggle and the spray callout', () => {
  const product = read('sections/cb-product.liquid');
  assert.match(product, /render 'cb-blade-style'/);
  const toggle = read('snippets/cb-blade-style.liquid');
  assert.match(toggle, /data-cb-blade-style="standard"/);
  assert.match(toggle, /data-cb-blade-style="spray"/);
  assert.match(toggle, /data-cb-spray-callout hidden/);
  assert.match(toggle, /Spray wiper/);
  assert.match(toggle, /built-in washer nozzles/);
  assert.doesNotMatch(toggle, /Photos and fitting demo/);
  assert.match(toggle, /pages\/contact\?vehicle=/);
  assert.match(toggle, /style=spray/);
});

test('the fitting modal keeps the spray media hook without a placeholder', () => {
  const modal = read('snippets/cb-car-video-modal.liquid');
  assert.match(modal, /data-cb-spray-media hidden/);
  assert.doesNotMatch(modal, /Spray Wiper photos and fitting demo/);
  assert.doesNotMatch(modal, /Coming from our Australian warehouse/);
});

test('the home page section offers the three 3D blades and one viewer host', () => {
  const showcase = read('sections/cb-3d-showcase.liquid');
  assert.match(showcase, /data-cb-blade-3d-tab="standard"/);
  assert.match(showcase, /data-cb-blade-3d-tab="spray"/);
  assert.match(showcase, /data-cb-blade-3d-tab="rear"/);
  assert.match(showcase, /<div class="cb-showcase3d__view" data-cb-blade-3d><\/div>/);
  const index = JSON.parse(read('templates/index.json'));
  assert.equal(index.sections['cb-3d-showcase'].type, 'cb-3d-showcase');
  const bladeTypes = index.order.indexOf('cb-blade-types');
  assert.equal(index.order[bladeTypes + 1], 'cb-3d-showcase');
});

test('the theme publishes the three optional 3D model URLs', () => {
  const layout = read('layout/theme.liquid');
  for (const name of ['cb-blade-3d-standard', 'cb-blade-3d-spray', 'cb-blade-3d-rear']) {
    assert.match(layout, new RegExp(`<meta name="${name}" content=`));
  }
  const schema = JSON.parse(read('config/settings_schema.json'));
  const group = schema.find((entry) => entry.name === '3D Wiper Models');
  assert.ok(group !== undefined, 'the 3D Wiper Models settings group is missing');
  assert.deepEqual(
    group.settings.map((setting) => setting.id),
    ['blade_3d_standard_url', 'blade_3d_spray_url', 'blade_3d_rear_url'],
  );
  for (const setting of group.settings) {
    assert.equal(setting.type, 'url');
    // Shopify rejects a blank default on a url setting, so a default is a bug.
    assert.equal(Object.hasOwn(setting, 'default'), false);
  }
});

test('the contact section is on the contact page and on the search fallback', () => {
  const contact = read('sections/cb-contact.liquid');
  assert.match(contact, /form 'contact'/);
  assert.match(contact, /name="contact\[name\]"/);
  assert.match(contact, /name="contact\[email\]"/);
  assert.match(contact, /name="contact\[vehicle\]"/);
  assert.match(contact, /data-cb-contact-style/);
  assert.match(contact, /name="contact\[body\]"/);
  assert.match(contact, /data-cb-contact-host/);

  assert.equal(JSON.parse(read('templates/page.contact.json')).sections['cb-contact'].type, 'cb-contact');
  assert.equal(JSON.parse(read('templates/search.json')).sections['cb-contact'].type, 'cb-contact');
});

test('the request link keeps the contact page path the storefront tests pin', () => {
  const kit = readFileSync(join(ROOT, 'src/kit.ts'), 'utf8');
  assert.match(kit, /\/pages\/contact\?vehicle=/);
});

test('every section stays inside the 300-line cap', () => {
  for (const name of readdirSync(join(ROOT, 'sections'))) {
    const lines = read(join('sections', name)).split('\n').length;
    assert.ok(lines <= 300, `sections/${name} is ${String(lines)} lines, cap is 300`);
  }
});
