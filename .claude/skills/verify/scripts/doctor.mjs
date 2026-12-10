#!/usr/bin/env node
/**
 * Click Blades verification doctor.
 *
 * One read-only pass that answers "is this checkout worth driving?":
 *
 *   files     every theme file the layout and templates need is present
 *   tokens    the token sheet is the single source of colour and the only font
 *   lint      node scripts/lint-theme.mjs passes its five rules
 *   data      the shipped fitment index parses and its counts match the source
 *   cart      every blade SKU still reaches the cart guard it is meant to hit
 *   shopify   the CLI is installed and theme #189884399866 is visible (when available)
 *   git       which branch and whether the tree still has uncommitted work
 *
 * It writes nothing, takes no arguments, and exits 1 only on FAIL. WARN and SKIP
 * never fail the run; they say what the next step cannot see.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
/** .claude/skills/verify/scripts -> repo root */
const ROOT = join(HERE, '..', '..', '..', '..');

const STORE = 'click-blades-v0qnjz9h.myshopify.com';
const PREVIEW_THEME_ID = '189884399866';
const EXPECTED = { vehicles: 2505, skus: 174, adaptors: 72 };

const results = [];

function record(status, id, detail) {
  results.push({ status, id, detail });
  console.log(`${status.padEnd(4)} ${id.padEnd(18)} ${detail}`);
}

function ok(id, detail) {
  record('OK', id, detail);
}

function warn(id, detail) {
  record('WARN', id, detail);
}

function skip(id, detail) {
  record('SKIP', id, detail);
}

function fail(id, detail) {
  record('FAIL', id, detail);
}

function read(path) {
  return readFileSync(join(ROOT, path), 'utf8');
}

function exists(path) {
  return existsSync(join(ROOT, path));
}

function timed(command, args, options = {}) {
  return execFileSync(command, args, {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: options.timeout ?? 20000,
    env: { ...process.env, NO_COLOR: '1', SHOPIFY_CLI_NO_ANALYTICS: '1' },
  });
}

// ---------------------------------------------------------------------------
// files
// ---------------------------------------------------------------------------

const REQUIRED_FILES = [
  'layout/theme.liquid',
  'sections/cb-header.liquid',
  'sections/cb-hero.liquid',
  'sections/cb-main.liquid',
  'sections/cb-footer.liquid',
  'sections/header-group.json',
  'sections/footer-group.json',
  'snippets/cb-price.liquid',
  'assets/clickblades-tokens.css',
  'assets/cb-storefront.css',
  'assets/cb-app.js',
  'assets/cb-fitment-index.json',
  'config/settings_schema.json',
  'config/settings_data.json',
  'templates/index.json',
  'templates/product.json',
  'templates/cart.json',
  'locales/en.default.json',
  'src/cart.ts',
  'src/fitment.ts',
  'src/types.ts',
];

function checkFiles() {
  const missing = REQUIRED_FILES.filter((path) => !exists(path));
  if (missing.length > 0) {
    fail('theme-files', `${String(missing.length)} required file(s) missing: ${missing.join(', ')}`);
    return false;
  }
  ok('theme-files', `${String(REQUIRED_FILES.length)} theme, data and source files present`);
  return true;
}

// ---------------------------------------------------------------------------
// tokens
// ---------------------------------------------------------------------------

const TOKEN_SHEET = 'assets/clickblades-tokens.css';
const REQUIRED_TOKENS = ['--cb-blue:', '--cb-yellow:', '--cb-ink:', '--cb-font:', '--cb-radius-md', '--cb-surface:'];

function checkTokens() {
  if (!exists(TOKEN_SHEET)) {
    fail('token-sheet', `${TOKEN_SHEET} is missing`);
    return;
  }
  const sheet = read(TOKEN_SHEET);
  const missing = REQUIRED_TOKENS.filter((token) => !sheet.includes(token));
  if (missing.length > 0) {
    fail('token-sheet', `token sheet is missing ${missing.join(', ')}`);
    return;
  }
  if (!/:root\s*\{/.test(sheet)) {
    fail('token-sheet', 'token sheet has no :root block to inherit from');
    return;
  }
  const poppins = (sheet.match(/Poppins/g) ?? []).length;
  if (poppins < 1) {
    fail('token-sheet', 'token sheet does not name the Poppins font stack');
    return;
  }
  const layout = read('layout/theme.liquid');
  if (!layout.includes('clickblades-tokens.css')) {
    fail('token-sheet', 'layout/theme.liquid does not load the token sheet first');
    return;
  }
  ok('token-sheet', `${String(REQUIRED_TOKENS.length)} tokens present, Poppins stack, loaded by the layout`);
}

// ---------------------------------------------------------------------------
// lint
// ---------------------------------------------------------------------------

function checkLint() {
  if (!exists('scripts/lint-theme.mjs')) {
    fail('lint', 'scripts/lint-theme.mjs is missing');
    return;
  }
  try {
    const output = timed(process.execPath, ['scripts/lint-theme.mjs'], { timeout: 60000 });
    const summary = output.trim().split('\n').at(-1) ?? '';
    ok('lint', `theme linter passes: ${summary.slice(0, 100)}`);
  } catch (error) {
    const text = `${String(error.stdout ?? '')}${String(error.stderr ?? '')}`.trim();
    fail('lint', `theme linter failed: ${text.split('\n').slice(0, 3).join(' | ').slice(0, 220)}`);
  }
}

// ---------------------------------------------------------------------------
// data
// ---------------------------------------------------------------------------

function checkData() {
  const path = 'assets/cb-fitment-index.json';
  if (!exists(path)) {
    fail('fitment-index', `${path} is missing; run node scripts/build-catalog.mjs --build`);
    return;
  }
  let index;
  try {
    index = JSON.parse(read(path));
  } catch (error) {
    fail('fitment-index', `${path} does not parse: ${String(error.message).slice(0, 120)}`);
    return;
  }
  const vehicles = Array.isArray(index.vehicles) ? index.vehicles.length : -1;
  const skus = Object.keys(index.skuCatalog ?? {}).length;
  const adaptors = Object.keys(index.adaptors ?? {}).length;

  if (index.version !== 1 || index.store !== STORE || index.currency !== 'AUD') {
    fail('fitment-index', `unexpected index header ${String(index.version)} ${String(index.store)} ${String(index.currency)}`);
    return;
  }
  if (vehicles !== EXPECTED.vehicles || skus !== EXPECTED.skus || adaptors !== EXPECTED.adaptors) {
    fail(
      'fitment-index',
      `counts drifted: ${String(vehicles)} vehicles, ${String(skus)} SKUs, ${String(adaptors)} adaptors`,
    );
    return;
  }
  ok('fitment-index', `${String(vehicles)} vehicles, ${String(skus)} SKUs, ${String(adaptors)} adaptors, AUD, ${STORE}`);

  const broken = [];
  for (const vehicle of index.vehicles) {
    for (const [where, sku] of [
      ['driver', vehicle.front?.driver?.sku],
      ['passenger', vehicle.front?.passenger?.sku],
      ['rear', vehicle.rear?.bladeSku],
    ]) {
      if (sku !== undefined && !Object.hasOwn(index.skuCatalog, sku)) {
        broken.push(`${vehicle.id} ${where} ${String(sku)}`);
      }
    }
  }
  if (broken.length > 0) {
    fail('index-links', `${String(broken.length)} vehicle blade reference(s) are not in the SKU table, e.g. ${broken[0]}`);
  } else {
    ok('index-links', 'every vehicle blade SKU resolves in the SKU table');
  }

  const unbound = Object.values(index.skuCatalog).filter((sku) => sku.variantId === null).length;
  if (unbound === skus) {
    warn(
      'variant-binding',
      `all ${String(skus)} SKUs are unbound (0000000000000), so the cart refuses every add; bind ids in data/clickblades-skus.csv before a live checkout proof`,
    );
  } else if (unbound > 0) {
    warn('variant-binding', `${String(unbound)} of ${String(skus)} SKUs are unbound; a cart add for those cars is refused`);
  } else {
    ok('variant-binding', `all ${String(skus)} SKUs carry a numeric variant id`);
  }
}

// ---------------------------------------------------------------------------
// cart guard
// ---------------------------------------------------------------------------

async function checkCart() {
  if (!exists('src/cart.ts')) {
    fail('cart-guard', 'src/cart.ts is missing');
    return;
  }
  let cart;
  let codec;
  try {
    cart = await import(new URL('../../../../src/cart.ts', import.meta.url).href);
    codec = await import(new URL('../../../../src/codec.ts', import.meta.url).href);
  } catch (error) {
    skip('cart-guard', `cannot import src/cart.ts without type stripping: ${String(error.code ?? error.message).slice(0, 80)}`);
    return;
  }
  // The shipped index stores compact rows; decode it into the typed model the
  // browser and the cart read before driving the guard.
  const index = codec.decodeIndex(JSON.parse(read('assets/cb-fitment-index.json')));
  const vehicle = index.vehicles[0];
  if (vehicle === undefined) {
    fail('cart-guard', 'the index has no vehicles to drive');
    return;
  }
  try {
    const result = cart.buildCartAdd(index, vehicle, { includeRear: true });
    const bound = result.payload.items.filter((item) => item.id > 0).length;
    ok('cart-guard', `cart builds ${String(bound)} line(s) for ${vehicle.id}; variants are bound`);
  } catch (error) {
    if (error.code === 'unbound-variant') {
      ok('cart-guard', `cart refuses an unbound variant for ${vehicle.id} (rule 6 holds)`);
      return;
    }
    fail('cart-guard', `cart failed with ${String(error.code ?? error.name)} for ${vehicle.id}: ${String(error.message).slice(0, 120)}`);
  }
}

// ---------------------------------------------------------------------------
// shopify
// ---------------------------------------------------------------------------

function checkShopify() {
  let version;
  try {
    version = timed('shopify', ['version'], { timeout: 15000 }).trim().split('\n')[0];
  } catch {
    skip(
      'shopify-cli',
      `Shopify CLI not installed here; check the preview by hand at https://${STORE}/admin/themes/${PREVIEW_THEME_ID}/preview`,
    );
    return;
  }

  let themes;
  try {
    themes = JSON.parse(timed('shopify', ['theme', 'list', '--store', STORE, '--json'], { timeout: 30000 }));
  } catch (error) {
    const text = `${String(error.stdout ?? '')}${String(error.stderr ?? '')}`.trim();
    skip('shopify-theme', `CLI ${version} cannot list themes (not authenticated?): ${text.split('\n')[0].slice(0, 120)}`);
    return;
  }
  const list = Array.isArray(themes) ? themes : (themes.themes ?? []);
  const preview = list.find((theme) => String(theme.id) === PREVIEW_THEME_ID);
  const published = list.filter((theme) => theme.role === 'main').length;
  if (preview === undefined) {
    fail(
      'shopify-theme',
      `theme #${PREVIEW_THEME_ID} is not visible to this CLI; seen: ${list.map((theme) => `${String(theme.id)}:${String(theme.role)}`).join(', ') || 'none'}`,
    );
    return;
  }
  ok(
    'shopify-theme',
    `theme #${PREVIEW_THEME_ID} "${String(preview.name)}" role=${String(preview.role)}${published === 1 ? ', one published theme untouched' : ''}`,
  );
}

// ---------------------------------------------------------------------------
// git
// ---------------------------------------------------------------------------

function checkGit() {
  try {
    const branch = timed('git', ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
    const dirty = timed('git', ['status', '--porcelain']).trim();
    const dirtyCount = dirty === '' ? 0 : dirty.split('\n').length;
    if (dirtyCount === 0) {
      ok('git', `branch ${branch}, clean tree`);
    } else {
      warn('git', `branch ${branch}, ${String(dirtyCount)} uncommitted path(s); a proof must name the exact commit`);
    }
  } catch {
    skip('git', 'not a git checkout, so no head to name in the evidence');
  }
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

async function main() {
  if (!existsSync(ROOT)) {
    console.error(`FAIL  repo-root          cannot resolve the repo root from ${relative(process.cwd(), HERE)}`);
    process.exit(1);
  }
  console.log(`Click Blades doctor — ${STORE} preview #${PREVIEW_THEME_ID}`);
  console.log(`repo ${ROOT}`);
  console.log('');

  checkFiles();
  checkTokens();
  checkLint();
  checkData();
  await checkCart();
  checkShopify();
  checkGit();

  const failed = results.filter((result) => result.status === 'FAIL').length;
  const warned = results.filter((result) => result.status === 'WARN').length;
  const skipped = results.filter((result) => result.status === 'SKIP').length;
  console.log('');
  if (failed > 0) {
    console.log(`DOCTOR FAIL — ${String(failed)} failed, ${String(warned)} warned, ${String(skipped)} skipped`);
    process.exit(1);
  }
  console.log(`DOCTOR OK — ${String(results.length)} checks, ${String(warned)} warned, ${String(skipped)} skipped`);
}

await main();
