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
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { blade3dVariant, NO_BLADE_3D_URLS, parseBlade3dUrls, selectBlade3dUrl } from '../src/blade-3d.ts';
import { decodeIndex } from '../src/codec.ts';
import { readContactPrefill } from '../src/contact.ts';
import {
  BLADE_STYLE_LABELS,
  buildKitView,
  KIT_PILL_LABELS,
  kitPillText,
  parseBladeStyle,
  pickSlipStyleLine,
} from '../src/kit.ts';
import {
  bladeCurveGeometry,
  bladePhotoWidthPercent,
  clipPhotoForLabel,
  diagramLinesForKit,
  kitVariantFor,
  parseBladePhotoUrls,
  readClipPhotoMap,
  resolveKitCartPayload,
  selectBladePhotoUrl,
} from '../src/product-page.ts';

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

test('the warehouse pick slip is off by default and gated in the theme settings', () => {
  const schema = JSON.parse(read('config/settings_schema.json'));
  const cartGroup = schema.find((group) => group.name === 'Cart');
  assert.ok(cartGroup, 'expected a Cart settings group');
  const toggle = cartGroup.settings.find((setting) => setting.id === 'show_warehouse_pick_slip');
  assert.ok(toggle, 'expected show_warehouse_pick_slip in the Cart settings group');
  assert.equal(toggle.type, 'checkbox');
  assert.equal(toggle.default, false);

  const product = read('sections/cb-product.liquid');
  const gatePattern = /\{%-?\s*if settings\.show_warehouse_pick_slip\s*-?%\}\s*<details class="cb-pickslip-details">[\s\S]*?<\/details>\s*\{%-?\s*endif\s*-?%\}/;
  assert.match(product, gatePattern, 'expected .cb-pickslip-details gated behind settings.show_warehouse_pick_slip');
});

// ---------------------------------------------------------------------------
// Unbound Spray Wiper cart guard
// ---------------------------------------------------------------------------

const STANDARD_VARIANTS = [
  { id: 41001, title: 'Front Pair', price: 59, compareAt: 0, available: true },
  { id: 41002, title: 'Front & Rear', price: 79, compareAt: 0, available: true },
];

function top50VehicleWithSpraySkus(index) {
  const vehicle = index.vehicles.find(
    (entry) =>
      index.kitProductVehicleIds.includes(entry.id) &&
      entry.front.kind === 'pair' &&
      entry.rear !== null &&
      Object.hasOwn(index.skuCatalog, `${String(entry.front.driver.in)}-WET`) &&
      Object.hasOwn(index.skuCatalog, `${String(entry.front.passenger.in)}-WET`),
  );
  assert.ok(vehicle, 'expected a Top-50 vehicle with a rear blade and both Spray Wiper SKUs');
  return vehicle;
}

function withSprayFrontSkus(vehicle, view) {
  const frontLines = view.lines.filter((line) => line.role === 'front');
  return {
    ...vehicle,
    front: {
      ...vehicle.front,
      driver: { ...vehicle.front.driver, sku: frontLines[0].sku },
      passenger: { ...vehicle.front.passenger, sku: frontLines[1].sku },
    },
  };
}

test('a Spray Wiper kit never borrows a Standard Beam Shopify variant', () => {
  assert.deepEqual(kitVariantFor(STANDARD_VARIANTS, 'front', 'standard'), STANDARD_VARIANTS[0]);
  assert.deepEqual(kitVariantFor(STANDARD_VARIANTS, 'front-rear', 'standard'), STANDARD_VARIANTS[1]);
  assert.equal(kitVariantFor(STANDARD_VARIANTS, 'front', 'spray'), undefined);
  assert.equal(kitVariantFor(STANDARD_VARIANTS, 'front-rear', 'spray'), undefined);
});

test('an unbound Spray Wiper kit refuses a cart payload while Standard still sells', () => {
  const decoded = decodeIndex(JSON.parse(read('assets/cb-fitment-index.json')));
  const index = {
    ...decoded,
    skuCatalog: Object.fromEntries(
      Object.entries(decoded.skuCatalog).map(([sku, blade]) => [sku, { ...blade, variantId: null }]),
    ),
  };
  assert.equal(
    Object.values(index.skuCatalog).every((blade) => blade.variantId === null),
    true,
    'every SKU must be explicitly unbound for this guard test',
  );
  const vehicle = top50VehicleWithSpraySkus(index);
  const standardView = buildKitView(index, vehicle, 'standard');
  const sprayView = buildKitView(index, vehicle, 'spray');
  assert.equal(standardView.bound, false);
  assert.equal(sprayView.bound, false);
  assert.deepEqual(sprayView.kits.map((kit) => kit.key), ['front']);

  const standardFronts = standardView.lines.filter((line) => line.role === 'front');
  const sprayFronts = sprayView.lines.filter((line) => line.role === 'front');
  assert.ok(standardFronts.every((line) => line.sku.endsWith('-FRONT')));
  assert.ok(sprayFronts.every((line) => line.sku.endsWith('-WET')));

  const styledVehicle = withSprayFrontSkus(vehicle, sprayView);
  for (const [key, selectedVariantId] of [
    ['front', STANDARD_VARIANTS[0].id],
    ['front-rear', STANDARD_VARIANTS[1].id],
  ]) {
    assert.equal(
      resolveKitCartPayload({
        index,
        view: sprayView,
        styledVehicle,
        key,
        style: 'spray',
        isPageVehicle: true,
        selectedVariantId,
      }),
      null,
      `Spray Wiper ${key} must not bill a Standard Beam kit variant`,
    );
  }

  const standardPayload = resolveKitCartPayload({
    index,
    view: standardView,
    styledVehicle: vehicle,
    key: 'front',
    style: 'standard',
    isPageVehicle: true,
    selectedVariantId: STANDARD_VARIANTS[0].id,
  });
  assert.ok(standardPayload !== null);
  assert.equal(standardPayload.items.length, 1);
  assert.equal(standardPayload.items[0].id, STANDARD_VARIANTS[0].id);
  assert.equal(standardPayload.items[0].properties.Kit, 'Front Pair');
  assert.equal(standardPayload.items[0].properties['Driver SKU'], standardFronts[0].sku);
  assert.equal(standardPayload.items[0].properties['Passenger SKU'], standardFronts[1].sku);
});

test('the real Hilux is bound in both blade styles and adds exact multi-SKU payloads', () => {
  const index = decodeIndex(JSON.parse(read('assets/cb-fitment-index.json')));
  const hilux = index.vehicles.find(
    (entry) =>
      entry.make === 'Toyota' &&
      entry.model === 'Hilux' &&
      entry.yearFrom === 2015 &&
      entry.yearTo === 2026,
  );
  assert.ok(hilux !== undefined, 'expected the 2015-2026 Toyota Hilux in the index');
  assert.equal(hilux.front.kind, 'pair');
  assert.equal(hilux.front.driver.sku, '22-FRONT');
  assert.equal(hilux.front.passenger.sku, '16-FRONT');
  assert.equal(hilux.rear, null);

  const liveIds = {
    '22-FRONT': 69182961123578,
    '16-FRONT': 69182960599290,
    '22-WET': 69182963089658,
    '16-WET': 69182961844474,
  };
  for (const [sku, id] of Object.entries(liveIds)) {
    assert.equal(index.skuCatalog[sku]?.variantId, id, `${sku} must carry its live Shopify variant id`);
  }

  const standardView = buildKitView(index, hilux, 'standard');
  const sprayView = buildKitView(index, hilux, 'spray');
  assert.equal(standardView.bound, true);
  assert.equal(sprayView.bound, true);
  assert.deepEqual(standardView.kits.map((kit) => kit.key), ['front']);
  assert.deepEqual(sprayView.kits.map((kit) => kit.key), ['front']);

  const standardFronts = standardView.lines.filter((line) => line.role === 'front');
  const sprayFronts = sprayView.lines.filter((line) => line.role === 'front');
  assert.deepEqual(standardFronts.map((line) => line.sku), ['22-FRONT', '16-FRONT']);
  assert.deepEqual(sprayFronts.map((line) => line.sku), ['22-WET', '16-WET']);

  const standardPayload = resolveKitCartPayload({
    index,
    view: standardView,
    styledVehicle: hilux,
    key: 'front',
    style: 'standard',
    isPageVehicle: true,
    selectedVariantId: STANDARD_VARIANTS[0].id,
  });
  assert.ok(standardPayload !== null);
  assert.deepEqual(
    standardPayload.items.map((item) => item.id),
    [liveIds['22-FRONT'], liveIds['16-FRONT']],
  );
  assert.deepEqual(
    standardPayload.items.map((item) => item.properties.Position),
    ['Driver', 'Passenger'],
  );

  const styledVehicle = withSprayFrontSkus(hilux, sprayView);
  const sprayPayload = resolveKitCartPayload({
    index,
    view: sprayView,
    styledVehicle,
    key: 'front',
    style: 'spray',
    isPageVehicle: true,
    selectedVariantId: STANDARD_VARIANTS[0].id,
  });
  assert.ok(sprayPayload !== null);
  assert.deepEqual(
    sprayPayload.items.map((item) => item.id),
    [liveIds['22-WET'], liveIds['16-WET']],
  );
  assert.deepEqual(
    sprayPayload.items.map((item) => item.properties.Position),
    ['Driver', 'Passenger'],
  );
  assert.ok(sprayPayload.items.every((item) => Number.isInteger(item.id) && item.id > 0));
  assert.ok(sprayPayload.items.every((item) => item.id !== STANDARD_VARIANTS[0].id));
  assert.ok(sprayPayload.items.every((item) => item.quantity === 1));
});

test('the CX-5 offers Front + Rear on Standard Beam, Front Only on Spray Wiper, and spray bound ignores an unbound rear', () => {
  const index = decodeIndex(JSON.parse(read('assets/cb-fitment-index.json')));
  const cx5 = index.vehicles.find((vehicle) => vehicle.id === 'mazda-cx-5-2017-2026-kf');
  assert.ok(cx5 !== undefined, 'the CX-5 with a rear wiper is missing');
  assert.notEqual(cx5.rear, null);
  const standardView = buildKitView(index, cx5, 'standard');
  const sprayView = buildKitView(index, cx5, 'spray');
  assert.deepEqual(standardView.kits.map((kit) => kit.key), ['front', 'front-rear']);
  assert.deepEqual(sprayView.kits.map((kit) => kit.key), ['front']);
  assert.equal(sprayView.bound, true);
  assert.equal(
    standardView.kits.some((kit) => kit.key === 'rear') || sprayView.kits.some((kit) => kit.key === 'rear'),
    false,
  );

  const rearUnbound = {
    ...index,
    skuCatalog: Object.fromEntries(
      Object.entries(index.skuCatalog).map(([sku, blade]) => [
        sku,
        sku.endsWith('-REAR') ? { ...blade, variantId: null } : blade,
      ]),
    ),
  };
  const standardUnboundRear = buildKitView(rearUnbound, cx5, 'standard');
  const sprayUnboundRear = buildKitView(rearUnbound, cx5, 'spray');
  assert.equal(standardUnboundRear.bound, false);
  assert.equal(sprayUnboundRear.bound, true);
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
// Blade diagram, kit filtering and optional blade photos
// ---------------------------------------------------------------------------

test('every blade silhouette centres on the 300px viewBox', () => {
  for (const sizeIn of [14, 16, 26, 28]) {
    for (const isRear of [false, true]) {
      const curve = bladeCurveGeometry(sizeIn, isRear);
      const beam = /^M ([\d.]+) 34 Q 150 [\d.]+ ([\d.]+) 34/.exec(curve.beamPath);
      assert.ok(beam !== null, `${String(sizeIn)}in blade has no curve`);
      assert.equal((Number(beam[1]) + Number(beam[2])) / 2, 150);
      assert.match(curve.edgePath, / Q 150 /);
      assert.equal(curve.clipX + curve.clipWidth / 2, 150);
    }
  }
});

test('diagramLinesForKit filters the diagram rows by the selected kit', () => {
  const index = decodeIndex(JSON.parse(read('assets/cb-fitment-index.json')));
  const cx5 = index.vehicles.find((vehicle) => vehicle.id === 'mazda-cx-5-2017-2026-kf');
  assert.ok(cx5 !== undefined, 'the CX-5 with a rear wiper is missing');
  assert.notEqual(cx5.rear, null);
  const view = buildKitView(index, cx5, 'standard');

  const front = diagramLinesForKit(view, 'front');
  assert.deepEqual(
    front.map((line) => line.row),
    ['driver', 'passenger'],
  );
  assert.ok(front.every((line) => !line.isRear));

  const frontRear = diagramLinesForKit(view, 'front-rear');
  assert.deepEqual(
    frontRear.map((line) => line.row),
    ['driver', 'passenger', 'rear'],
  );
  assert.equal(frontRear.at(-1)?.isRear, true);

  const rear = diagramLinesForKit(view, 'rear');
  assert.deepEqual(
    rear.map((line) => line.row),
    ['rear'],
  );
  assert.equal(rear.length, 1);
  assert.equal(rear[0]?.isRear, true);
});

test('blade photo meta tags parse and pick the matching photo per style and role', () => {
  const photos = parseBladePhotoUrls((name) => {
    if (name === 'cb-blade-photo-standard') {
      return ' https://cdn.shopify.com/blade-standard.jpg ';
    }
    if (name === 'cb-blade-photo-spray') {
      return 'https://cdn.shopify.com/blade-spray.jpg';
    }
    if (name === 'cb-blade-photo-rear') {
      return 'https://cdn.shopify.com/blade-rear.jpg';
    }
    return null;
  });
  assert.deepEqual(photos, {
    standard: 'https://cdn.shopify.com/blade-standard.jpg',
    spray: 'https://cdn.shopify.com/blade-spray.jpg',
    rear: 'https://cdn.shopify.com/blade-rear.jpg',
  });
  assert.equal(selectBladePhotoUrl(photos, 'standard', false), photos.standard);
  assert.equal(selectBladePhotoUrl(photos, 'spray', false), photos.spray);
  assert.equal(selectBladePhotoUrl(photos, 'standard', true), photos.rear);
  assert.equal(selectBladePhotoUrl(photos, 'spray', true), photos.rear);

  const withoutSpray = { ...photos, spray: '' };
  assert.equal(selectBladePhotoUrl(withoutSpray, 'spray', false), photos.standard);
  const none = parseBladePhotoUrls(() => null);
  assert.deepEqual(none, { standard: '', spray: '', rear: '' });
  assert.equal(selectBladePhotoUrl(none, 'standard', false), '');
  assert.equal(selectBladePhotoUrl(none, 'spray', true), '');
});

test('blade photos scale proportionally by inch length and stay bounded', () => {
  assert.equal(bladePhotoWidthPercent(14), 50);
  assert.equal(bladePhotoWidthPercent(21), 75);
  assert.equal(bladePhotoWidthPercent(26), 93);
  assert.equal(bladePhotoWidthPercent(28), 100);
  assert.equal(bladePhotoWidthPercent(4), 25);
  assert.equal(bladePhotoWidthPercent(40), 100);
});

test('the theme publishes the three blade photo URLs with built-in Standard Beam, Spray Wiper and Rear defaults', () => {
  const layout = read('layout/theme.liquid');
  const standard = `<meta name="cb-blade-photo-standard" content="{% if settings.blade_photo_standard != blank %}{{ settings.blade_photo_standard | image_url: width: 900 | escape }}{% else %}{{ 'cb-blade-standard.png' | asset_url | escape }}{% endif %}">`;
  assert.ok(layout.includes(standard), 'the Standard Beam meta tag or default asset fallback changed');
  assert.ok(layout.includes("{{ 'cb-blade-standard.png' | asset_url | escape }}"), 'the Standard Beam default asset URL is missing');
  const spray = `<meta name="cb-blade-photo-spray" content="{% if settings.blade_photo_spray != blank %}{{ settings.blade_photo_spray | image_url: width: 900 | escape }}{% else %}{{ 'cb-blade-spray.png' | asset_url | escape }}{% endif %}">`;
  assert.ok(layout.includes(spray), 'the Spray Wiper meta tag or default asset fallback changed');
  const rear = `<meta name="cb-blade-photo-rear" content="{% if settings.blade_photo_rear != blank %}{{ settings.blade_photo_rear | image_url: width: 900 | escape }}{% else %}{{ 'cb-blade-rear.png' | asset_url | escape }}{% endif %}">`;
  assert.ok(layout.includes(rear), 'the rear blade meta tag or default asset fallback changed');
  assert.equal(existsSync(join(ROOT, 'assets', 'cb-blade-rear.png')), true, 'assets/cb-blade-rear.png is missing');
  const schema = JSON.parse(read('config/settings_schema.json'));
  const group = schema.find((entry) => entry.name === 'Blade Photos');
  assert.ok(group !== undefined, 'the Blade Photos settings group is missing');
  assert.deepEqual(
    group.settings.map((setting) => setting.id),
    ['blade_photo_standard', 'blade_photo_spray', 'blade_photo_rear'],
  );
  assert.deepEqual(
    group.settings.map((setting) => setting.label),
    ['Standard Beam front blade photo', 'Spray Wiper front blade photo', 'Rear wiper blade photo'],
  );
  for (const setting of group.settings) {
    assert.equal(setting.type, 'image_picker');
    assert.equal(Object.hasOwn(setting, 'default'), false);
    assert.match(setting.info, /centered blade diagram/);
    assert.match(setting.info, /every car's exact inch length/);
  }
});

test('blade photos stay visible per row and draw an inline blade where a photo is missing', () => {
  const page = read('src/product-page.ts');
  assert.match(page, /rows\.every\(\(row\) => row\.url === ''\)/);
  assert.match(page, /attrs: \{ 'data-cb-diagram-photo-row': line\.row \}/);
  assert.match(page, /viewBox: '0 18 300 26'/);
  assert.match(page, /bladeCurveGeometry\(line\.sizeIn, line\.isRear\)/);
  assert.match(page, /class: 'cb-bladediagram cb-bladediagram--inline'/);
  const css = read('assets/cb-storefront.css');
  assert.match(css, /\.cb-bladediagram--inline \{[^}]*display: block;/);
});

test('product infographics settings and markup keep built-in photo fallbacks', () => {
  const schema = JSON.parse(read('config/settings_schema.json'));
  const group = schema.find((entry) => entry.name === 'Product Infographics');
  assert.ok(group !== undefined, 'the Product Infographics settings group is missing');
  assert.deepEqual(
    group.settings.map((setting) => setting.id),
    [
      'feature_photo_rain',
      'feature_photo_australia',
      'feature_photo_install',
      'feature_photo_aero',
      'feature_photo_uv',
      'feature_photo_spine',
    ],
  );
  assert.deepEqual(
    group.settings.map((setting) => setting.label),
    [
      'Streak-free rain photo',
      'Australian UV & road conditions photo',
      '2-minute click-on install photo',
      'Aerodynamic blade profile photo',
      'UV and corrosion resistance photo',
      'Dual spring-steel spine cutaway photo',
    ],
  );
  for (const setting of group.settings) {
    assert.equal(setting.type, 'image_picker');
    assert.equal(Object.hasOwn(setting, 'default'), false);
    assert.match(setting.info, /Leave blank/);
    assert.match(setting.info, /built-in studio photo/);
    assert.match(setting.info, /Matt can upload/);
  }

  const snippet = read('snippets/cb-product-why.liquid');
  assert.match(snippet, /data-cb-anatomy-infographic/);
  assert.match(snippet, /data-cb-feature-gallery/);
  assert.match(snippet, /data-cb-product-comparison/);
  assert.match(snippet, /data-cb-product-guarantee/);
  assert.match(snippet, /What makes Click Blades superior/);
  assert.match(snippet, /Built for Australian roads/);
  assert.match(snippet, /More than just wiper blades/);
  assert.match(snippet, /Try Click Blades risk free/);
  const dots = [...snippet.matchAll(/class="cb-anatomy__dot[^>]*>(\d)</g)].map((match) => match[1]);
  assert.deepEqual(dots, ['1', '2', '3', '4'], 'the blade carries four numbered callouts');
  const features = [...snippet.matchAll(/cb-why-highlight__number"[^>]*>(\d)<[\s\S]*?<h3[^>]*>([^<]+)</g)];
  assert.deepEqual(
    features.map((match) => `${match[1]}. ${match[2]}`),
    [
      '1. Graphite-Coated Rubber',
      '2. Dual Spring-Steel Spine',
      '3. Aerodynamic Wind Spoiler',
      '4. Pre-Matched Factory Clip',
    ],
  );
  assert.match(snippet, /class="cb-sizes__scroll cb-prod-compare__scroll"/);
  assert.match(snippet, /aria-label="Yes"/);
  assert.match(snippet, /aria-label="No"/);
  for (const [setting, file] of [
    ['feature_photo_rain', 'cb-shoot-rain-clear.jpg'],
    ['feature_photo_australia', 'cb-shoot-kit-flatlay.jpg'],
    ['feature_photo_install', 'cb-shoot-click-fit.jpg'],
    ['feature_photo_aero', 'cb-shoot-boxes-bonnet.jpg'],
    ['feature_photo_uv', 'cb-shoot-beam-macro.jpg'],
    ['feature_photo_spine', 'cb-shoot-wet-front.jpg'],
  ]) {
    assert.ok(snippet.includes(`settings.${setting} != blank`), `${setting} override is missing`);
    assert.ok(snippet.includes(`'${file}' | asset_url`), `${file} asset fallback is missing`);
    assert.equal(existsSync(join(ROOT, 'assets', file)), true, `assets/${file} is missing`);
  }
  assert.ok(snippet.includes("settings.blade_photo_standard != blank"), 'standard blade photo override is missing');
  assert.ok(snippet.includes("'cb-blade-standard.png' | asset_url"), 'standard blade asset fallback is missing');

  const images = [...snippet.matchAll(/<img\b[^>]*>/g)].map((match) => match[0]);
  assert.equal(images.length, 7, 'expected seven infographic images');
  for (const tag of images) {
    assert.match(tag, /\bwidth="\d+"/, `missing width attribute: ${tag}`);
    assert.match(tag, /\bheight="\d+"/, `missing height attribute: ${tag}`);
    const loading = tag.includes('cb-anatomy__blade') ? 'lazy' : 'eager';
    assert.ok(tag.includes(`loading="${loading}"`), `expected loading="${loading}": ${tag}`);
    assert.match(tag, /\bdecoding="async"/, `missing decoding attribute: ${tag}`);
    assert.match(tag, /\balt="[^"]+"/, `missing alt text: ${tag}`);
  }

  const lowered = snippet.toLowerCase();
  for (const brand of ['ezyfit', 'uniwiper', 'click shades', 'clickshades', 'sunshade', 'mywipersize']) {
    assert.equal(lowered.includes(brand), false, `foreign brand ${brand} leaked into the snippet`);
  }
});

test('adaptor clip photos resolve by embossed label and ignore case and spacing', () => {
  const map = {
    'Hook A1': '/cdn/cb-clip-1.jpg',
    'Clip B7': '/cdn/cb-clip-7.jpg',
  };
  assert.equal(clipPhotoForLabel('Hook A1', map), '/cdn/cb-clip-1.jpg');
  assert.equal(clipPhotoForLabel('  hook a1  ', map), '/cdn/cb-clip-1.jpg');
  assert.equal(clipPhotoForLabel('CLIP B7', map), '/cdn/cb-clip-7.jpg');
  assert.equal(clipPhotoForLabel('Clip B99', map), '');
  assert.equal(clipPhotoForLabel('', map), '');
  assert.equal(clipPhotoForLabel(null, map), '');
  assert.equal(clipPhotoForLabel(undefined, map), '');

  const parsed = readClipPhotoMap({
    querySelector: (selector) =>
      selector === '[data-cb-clip-photos]'
        ? { textContent: '{"Hook A1":"/cdn/cb-clip-1.jpg","Clip B7": 7,"Empty":"  "}' }
        : null,
  });
  assert.deepEqual(parsed, { 'Hook A1': '/cdn/cb-clip-1.jpg' });
  assert.deepEqual(
    readClipPhotoMap({ querySelector: () => ({ textContent: '{broken' }) }),
    {},
  );
  assert.deepEqual(readClipPhotoMap({ querySelector: () => null }), {});
});

test('the product section carries the confirmed clip photo map and adaptor photo hook', () => {
  const section = read('sections/cb-product.liquid');
  const block = /<script type="application\/json" data-cb-clip-photos>([\s\S]*?)<\/script>/.exec(section);
  assert.ok(block !== null, 'the data-cb-clip-photos JSON block is missing');
  const body = block[1];
  for (const [label, file] of [
    ['Hook A1', 'cb-clip-1.jpg'],
    ['Clip B1', 'cb-clip-2.jpg'],
    ['Clip B2', 'cb-clip-3.jpg'],
    ['Clip B3', 'cb-clip-4.jpg'],
    ['Clip B4', 'cb-clip-5.jpg'],
    ['Clip B5', 'cb-clip-6.jpg'],
    ['Clip B7', 'cb-clip-7.jpg'],
    ['Clip B8', 'cb-clip-8.jpg'],
    ['Clip B9', 'cb-clip-9.jpg'],
    ['Clip B12', 'cb-clip-10.jpg'],
    ['Clip C', 'cb-clip-11.jpg'],
    ['Clip E', 'cb-clip-12.jpg'],
    ['Clip H', 'cb-clip-13.jpg'],
  ]) {
    const entry = `"${label}": "{{ '${file}' | asset_url }}"`;
    assert.ok(body.includes(entry), `clip photo mapping for ${label} is missing`);
  }
  assert.match(section, /<img class="cb-adaptor__photo" data-cb-adaptor-photo alt="" width="96" height="96" loading="lazy" hidden>/);
  assert.match(section, /<svg class="cb-adaptor__svg" data-cb-adaptor-svg /);
  const lines = section.split('\n').length;
  assert.ok(lines <= 300, `sections/cb-product.liquid is ${String(lines)} lines, cap is 300`);
});

test('driver, passenger and rear blade beams share one charcoal ink fill', () => {
  const css = read('assets/cb-storefront.css');
  const beams =
    /\.cb-bladediagram__beam,\s*\.cb-bladediagram__beam--passenger,\s*\.cb-bladediagram__beam--rear \{([^}]*)\}/.exec(
      css,
    );
  assert.ok(beams !== null, 'the three blade beams do not share one rule');
  assert.match(beams[1], /fill:\s*var\(--cb-ink\);/);
  assert.doesNotMatch(css, /\.cb-bladediagram__beam--(?:passenger|rear)[^}]*--cb-blue-dark/);
  const clip = /\.cb-bladediagram__clip \{([^}]*)\}/.exec(css);
  assert.ok(clip !== null, 'the blade clip has no shared style');
  assert.match(clip[1], /fill:\s*var\(--cb-ink\);/);
  assert.match(clip[1], /stroke:\s*var\(--cb-surface\);/);
  assert.match(read('snippets/cb-car-preview-stage.liquid'), /data-cb-diagram-photos/);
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
  assert.match(toggle, /Spray Wiper/);
  assert.match(toggle, /built-in washer nozzles/);
  assert.doesNotMatch(toggle, /Photos and fitting demo/);
  assert.match(toggle, /pages\/contact\?vehicle=/);
  assert.match(toggle, /style=spray/);
  for (const photo of ['cb-blade-spray.png', 'cb-spray-kit.jpg']) {
    assert.ok(toggle.includes(`'${photo}' | asset_url`), `the spray callout does not show ${photo}`);
  }
});

test('the Spray Wiper shows its $99 front pair price on the product toggle, callout and home card', () => {
  const toggle = read('snippets/cb-blade-style.liquid');
  const pill = toggle.match(/<button[^>]*data-cb-blade-style="spray"[\s\S]*?<\/button>/)?.[0] ?? '';
  assert.ok(pill.includes('$99 · Built-in Nozzles'), 'the Spray Wiper toggle does not show $99');
  assert.ok(toggle.includes('Spray wiper option ($99 AUD front pair):'), 'the spray callout does not show $99');

  const cards = read('sections/cb-blade-types.liquid').split('<li class="cb-card cb-card--type');
  const sprayCard = cards.find((card) => card.includes('<h3 class="cb-card__title">Spray Wiper</h3>')) ?? '';
  assert.ok(
    sprayCard.includes('<span class="cb-badge">From $99 · Front pair</span>'),
    'the home Spray Wiper card does not show $99',
  );
});

test('the spray callout shows the spray hole macro as a labelled, zoomable photo', () => {
  const toggle = read('snippets/cb-blade-style.liquid');
  const tiles = toggle.match(/<li class="cb-spray-preview__item">[\s\S]*?<\/li>/g) ?? [];
  const macro = tiles.find((tile) => tile.includes("'cb-spray-holes.jpg' | asset_url"));
  assert.ok(macro !== undefined, 'the spray callout does not show the spray holes');
  assert.match(macro, /Built-in spray nozzles/);
  for (const tile of tiles) {
    assert.match(tile, /data-cb-zoom="spray"/);
  }
  for (const photo of ['cb-spray-holes.jpg', 'cb-spray-demo.jpg']) {
    const { size } = statSync(new URL(`../assets/${photo}`, import.meta.url));
    assert.ok(size > 0 && size <= 180 * 1024, `${photo} is ${size} bytes`);
  }
});

test('the fitting modal keeps the spray media hook without a placeholder', () => {
  const modal = read('snippets/cb-car-video-modal.liquid');
  assert.match(modal, /data-cb-spray-media hidden/);
  assert.doesNotMatch(modal, /Spray Wiper photos and fitting demo/);
  assert.doesNotMatch(modal, /Coming from our Australian warehouse/);
});

test('the 3D section offers three blades and one viewer host, and stays off the home page', () => {
  const showcase = read('sections/cb-3d-showcase.liquid');
  assert.match(showcase, /data-cb-blade-3d-tab="standard"/);
  assert.match(showcase, /data-cb-blade-3d-tab="spray"/);
  assert.match(showcase, /data-cb-blade-3d-tab="rear"/);
  assert.match(showcase, /<div class="cb-showcase3d__view" data-cb-blade-3d><\/div>/);
  const index = JSON.parse(read('templates/index.json'));
  assert.equal(Object.hasOwn(index.sections, 'cb-3d-showcase'), false);
  assert.equal(index.order.includes('cb-3d-showcase'), false);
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

test('the home page shows the fit video with Theme Editor controls', () => {
  const section = read('sections/cb-home-video.liquid');
  assert.match(section, /data-cb-home-video/);
  assert.match(
    section,
    /https:\/\/cdn\.shopify\.com\/videos\/c\/o\/v\/10d501d9fdd8462e94e96d31a8416eec\.mp4/,
  );
  assert.match(section, /'cb-home-video-poster\.jpg' \| asset_url/);
  assert.doesNotMatch(section, /\/assets\//);

  const schemaMatch = /\{%\s*schema\s*%\}([\s\S]*?)\{%\s*endschema\s*%\}/.exec(section);
  assert.ok(schemaMatch !== null, 'sections/cb-home-video.liquid has no schema block');
  const schema = JSON.parse(schemaMatch[1]);
  const settings = Object.fromEntries(schema.settings.map((setting) => [setting.id, setting]));
  assert.equal(settings.hosted_video?.type, 'video');
  assert.equal(settings.video_url?.type, 'url');
  // Shopify rejects a blank default on a url setting, so a default is a bug.
  assert.equal(Object.hasOwn(settings.video_url, 'default'), false);
  assert.equal(settings.poster_image?.type, 'image_picker');
  for (const card of [2, 3, 4]) {
    assert.equal(settings[`video_${String(card)}`]?.type, 'video');
    assert.equal(settings[`video_${String(card)}_url`]?.type, 'url');
    assert.equal(Object.hasOwn(settings[`video_${String(card)}_url`], 'default'), false);
  }
  assert.equal(settings.heading?.default, 'Watch Click Blades in action');
  assert.equal(settings.cta_label?.default, 'Find My Blades');
  assert.equal(schema.presets?.[0]?.name, 'Homepage fit video');

  const index = JSON.parse(read('templates/index.json'));
  assert.equal(index.sections['cb-home-video']?.type, 'cb-home-video');
  assert.deepEqual(index.order, [
    'cb-hero',
    'cb-stats-bar',
    'cb-au-conditions',
    'cb-reviews',
    'cb-delivery-safety',
    'cb-home-video',
    'cb-blade-types',
    'cb-direct-value',
    'cb-makes-grid',
    'cb-install-steps',
    'cb-guarantee',
    'cb-faq',
  ]);

  const poster = join(ROOT, 'assets/cb-home-video-poster.jpg');
  assert.equal(existsSync(poster), true, 'assets/cb-home-video-poster.jpg is missing');
  assert.ok(statSync(poster).size > 0, 'assets/cb-home-video-poster.jpg is empty');
});

test('every section stays inside the 300-line cap', () => {
  for (const name of readdirSync(join(ROOT, 'sections'))) {
    const lines = read(join('sections', name)).split('\n').length;
    assert.ok(lines <= 300, `sections/${name} is ${String(lines)} lines, cap is 300`);
  }
});
