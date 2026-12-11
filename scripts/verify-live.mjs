#!/usr/bin/env node
/**
 * Live storefront verification, on a real browser, on the real store.
 *
 * This runs on GitHub Actions (`ubuntu-latest`) through
 * `.github/workflows/verify-live.yml`, never on the shared VPS. It opens
 * Chromium at 390x844 as a phone and at 1440x900 as a desktop, unlocks the
 * storefront password when the shop still has one, and drives the paths a
 * customer takes:
 *
 *   1. the home page loads all 82 makes, the header search is visible and the
 *      page is 0px wider than the screen, with no console error;
 *   2. typing "Hilux" opens the header dropdown and a result opens a car page;
 *   3. a front-only car (Toyota Hilux ute) has no rear row in its blade drawing
 *      and one column on a phone, two on a desktop;
 *   4. a car with a rear wiper (Mazda CX-5) shows the rear row and offers all
 *      three kits.
 *
 * Every check prints PASS or FAIL, real screenshots land in
 * `.audit/verify-live/`, and the script exits non-zero when any check fails.
 *
 * Environment:
 *   STORE_URL                  defaults to https://click-blades-v0qnjz9h.myshopify.com
 *   SHOPIFY_STOREFRONT_PASSWORD  the shop password, from a GitHub Actions secret
 */

import { mkdirSync, writeFileSync } from 'node:fs';

import { chromium } from 'playwright';

const STORE_URL = (process.env['STORE_URL'] ?? 'https://click-blades-v0qnjz9h.myshopify.com').replace(
  /\/+$/,
  '',
);
const STOREFRONT_PASSWORD = process.env['SHOPIFY_STOREFRONT_PASSWORD'] ?? '';

const OUT_DIR = '.audit/verify-live';
const FRONT_ONLY_CAR = '/search?car=toyota-hilux-2015-2026-ute';
const REAR_WIPER_CAR = '/search?car=mazda-cx-5-2017-2026-kf';

/** The 82 makes in the index plus the placeholder option the picker adds. */
const MAKE_OPTION_COUNT = 83;

/** One phone and one desktop, both real Chromium. */
const VIEWPORTS = [
  {
    name: 'mobile-390',
    settings: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  },
  {
    name: 'desktop-1440',
    settings: { viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false },
  },
];

/** Visible boxes that must never reach past the right edge of the screen. */
const EDGE_SELECTORS = [
  '.cb-announce',
  '.cb-header',
  '.cb-header__search',
  '.cb-hero',
  '.cb-finder-card',
  '.cb-compare',
  '.cb-product',
];

const checks = [];
const failures = [];

function check(name, ok, detail = '') {
  const suffix = detail === '' ? '' : ` (${detail})`;
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}${suffix}`;
  checks.push(line);
  console.log(line);
  if (!ok) {
    failures.push(name);
  }
}

/** Collect every console error and uncaught exception a page raises. */
function watchErrors(page, bucket) {
  page.on('console', (message) => {
    if (message.type() === 'error') {
      bucket.push(`console: ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => {
    bucket.push(`pageerror: ${error.message}`);
  });
}

/** The shop is behind /password until it opens; unlock once per context. */
async function unlock(context) {
  const page = await context.newPage();
  try {
    const response = await page.goto(`${STORE_URL}/password`, { waitUntil: 'domcontentloaded' });
    const onPasswordPage = /\/password/.test(page.url());
    if (!onPasswordPage && response !== null && response.status() < 400) {
      return;
    }
    if (STOREFRONT_PASSWORD === '') {
      throw new Error(
        'The storefront asks for a password and SHOPIFY_STOREFRONT_PASSWORD is empty. Set the repository secret.',
      );
    }
    await page.fill('input[name="password"]', STOREFRONT_PASSWORD);
    const submit = page.locator('button[type="submit"], [type="submit"]').first();
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 30000 }),
      (await submit.count()) > 0
        ? submit.click()
        : page.press('input[name="password"]', 'Enter'),
    ]);
    if (/\/password/.test(page.url())) {
      throw new Error('The storefront password was rejected. Rotate SHOPIFY_STOREFRONT_PASSWORD.');
    }
  } finally {
    await page.close();
  }
}

/** How much wider than the screen the document is, and which boxes reach out. */
async function layoutProblems(page) {
  return page.evaluate((selectors) => {
    const offenders = [];
    for (const selector of selectors) {
      for (const element of document.querySelectorAll(selector)) {
        const style = getComputedStyle(element);
        if (style.display === 'none' || style.visibility === 'hidden') {
          continue;
        }
        const rect = element.getBoundingClientRect();
        if (rect.width === 0) {
          continue;
        }
        if (rect.right > window.innerWidth + 1) {
          offenders.push(`${selector} right=${String(Math.round(rect.right))}`);
        }
      }
    }
    return {
      scrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      innerWidth: window.innerWidth,
      offenders,
    };
  }, EDGE_SELECTORS);
}

async function checkNoOverflow(page, label) {
  const layout = await layoutProblems(page);
  check(
    `${label}: no horizontal overflow`,
    layout.scrollWidth <= layout.innerWidth && layout.bodyScrollWidth <= layout.innerWidth,
    `scrollWidth=${String(layout.scrollWidth)} innerWidth=${String(layout.innerWidth)}`,
  );
  check(
    `${label}: every header, hero, finder and compare box ends on screen`,
    layout.offenders.length === 0,
    layout.offenders.join(', '),
  );
}

async function isRearRowVisible(page) {
  const box = page.locator('[data-cb-diagram-row="rear"]');
  if ((await box.count()) === 0) {
    return { visible: false, display: 'missing' };
  }
  const display = await box.first().evaluate((element) => getComputedStyle(element).display);
  return { visible: await box.first().isVisible(), display };
}

async function gridColumnCount(page) {
  return page.evaluate(() => {
    const grid = document.querySelector('.cb-product__grid');
    if (grid === null) {
      return 0;
    }
    return getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/).length;
  });
}

async function openCarPage(page, path, label, screenshot) {
  const errors = [];
  watchErrors(page, errors);
  await page.goto(`${STORE_URL}${path}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-cb-car-preview-host]:not([hidden])', { timeout: 30000 });
  await page.waitForSelector('[data-cb-kit-title]', { timeout: 30000 });
  await page.waitForFunction(
    () => {
      const title = document.querySelector('[data-cb-kit-title]');
      return title !== null && (title.textContent ?? '').trim().length > 0;
    },
    { timeout: 30000 },
  );
  await page.waitForTimeout(400);
  await checkNoOverflow(page, label);
  await page.screenshot({ path: `${OUT_DIR}/${screenshot}`, fullPage: true });
  check(`${label}: no console error or uncaught exception`, errors.length === 0, errors.join(' | '));
}

async function verifyViewport(context, viewportName) {
  const page = await context.newPage();
  const label = viewportName === 'mobile-390' ? 'phone 390x844' : 'desktop 1440x900';

  // 1. Home page: the finder, the header search and a page that fits the screen.
  const homeErrors = [];
  watchErrors(page, homeErrors);
  await page.goto(`${STORE_URL}/`, { waitUntil: 'domcontentloaded' });
  let makeOptions = 0;
  try {
    await page.waitForFunction(
      (expected) => document.querySelectorAll('[data-cb-make] option').length >= expected,
      MAKE_OPTION_COUNT,
      { timeout: 30000 },
    );
  } catch {
    // Counted below so the failure names the real number.
  }
  makeOptions = await page.evaluate(
    () => document.querySelectorAll('[data-cb-make] option').length,
  );
  check(
    `${label}: all 82 makes load in the finder`,
    makeOptions >= MAKE_OPTION_COUNT,
    `${String(makeOptions)} options`,
  );
  check(
    `${label}: the header search input is visible`,
    await page.locator('[data-cb-header-input]').first().isVisible(),
  );
  await checkNoOverflow(page, `${label} home`);
  check(
    `${label} home: no console error or uncaught exception`,
    homeErrors.length === 0,
    homeErrors.join(' | '),
  );
  await page.screenshot({ path: `${OUT_DIR}/home-${viewportName}.png`, fullPage: true });

  // 2. Header search: type Hilux, open the dropdown, follow the first result.
  await page.locator('[data-cb-header-input]').first().fill('Hilux');
  let searchWorked = false;
  let landedOn = '';
  try {
    await page.waitForSelector('[data-cb-header-results]:not([hidden]) [data-cb-header-pick]', {
      timeout: 15000,
    });
    const resultCount = await page.locator('[data-cb-header-pick]').count();
    check(`${label}: typing Hilux opens the header dropdown`, resultCount > 0, `${String(resultCount)} rows`);
    await Promise.all([
      page.waitForURL(/\/search\?car=/, { timeout: 30000 }),
      page.locator('[data-cb-header-pick]').first().click(),
    ]);
    searchWorked = /\/search\?car=/.test(page.url());
    landedOn = page.url();
  } catch (error) {
    check(`${label}: the header search opens a car page`, false, String(error));
  }
  check(`${label}: the first search result lands on /search?car=`, searchWorked, landedOn);

  // 3. Front-only car: no stray Rear row, and the right number of columns.
  await openCarPage(
    page,
    FRONT_ONLY_CAR,
    `${label} front-only Hilux`,
    `hilux-${viewportName}.png`,
  );
  const hiluxTitle = (await page.locator('[data-cb-kit-title]').first().textContent()) ?? '';
  check(`${label}: the front-only car names itself in the H1`, hiluxTitle.includes('Hilux'), hiluxTitle.trim());
  check(
    `${label}: the Fits Your Vehicle card is visible`,
    await page.locator('.cb-vehicle-card').first().isVisible(),
  );
  const hiluxRear = await isRearRowVisible(page);
  check(
    `${label}: a front-only car hides the empty Rear row`,
    hiluxRear.visible === false,
    `display=${hiluxRear.display}`,
  );
  const columns = await gridColumnCount(page);
  const expectedColumns = viewportName === 'mobile-390' ? 1 : 2;
  check(
    `${label}: the car page grid has ${String(expectedColumns)} column(s)`,
    columns === expectedColumns,
    `${String(columns)} columns`,
  );

  // 4. Rear-wiper car: the Rear row is back and all three kits are pickable.
  await openCarPage(
    page,
    REAR_WIPER_CAR,
    `${label} CX-5 rear wiper`,
    `cx5-${viewportName}.png`,
  );
  const cx5Rear = await isRearRowVisible(page);
  check(`${label}: a car with a rear wiper shows the Rear row`, cx5Rear.visible, `display=${cx5Rear.display}`);
  const kitKeys = await page.evaluate(() =>
    [...document.querySelectorAll('[data-cb-kit-select] option[data-cb-kit-key]')].map(
      (option) => option.getAttribute('data-cb-kit-key') ?? '',
    ),
  );
  check(
    `${label}: Front Only, Front + Rear and Rear Only are all offered`,
    ['front', 'front-rear', 'rear'].every((key) => kitKeys.includes(key)),
    kitKeys.join(', '),
  );
  let everyKitSelectable = true;
  for (const key of ['front', 'front-rear', 'rear']) {
    const value = await page.evaluate((wanted) => {
      const select = document.querySelector('[data-cb-kit-select]');
      const option = select?.querySelector(`option[data-cb-kit-key="${wanted}"]`);
      if (!(select instanceof HTMLSelectElement) || !(option instanceof HTMLOptionElement)) {
        return null;
      }
      select.value = option.value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return select.value;
    }, key);
    if (value === null) {
      everyKitSelectable = false;
    }
  }
  check(`${label}: every kit option can be selected`, everyKitSelectable);

  await page.close();
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  console.log(`Verifying ${STORE_URL} in Chromium`);

  const browser = await chromium.launch();
  try {
    for (const viewport of VIEWPORTS) {
      const context = await browser.newContext({ ...viewport.settings, deviceScaleFactor: 1 });
      try {
        await unlock(context);
        await verifyViewport(context, viewport.name);
      } catch (error) {
        check(`${viewport.name}: the run finished`, false, String(error));
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }

  writeFileSync(`${OUT_DIR}/report.txt`, `${checks.join('\n')}\n`);
  console.log(`\n${String(checks.length - failures.length)}/${String(checks.length)} checks passed`);
  console.log(`Screenshots and the report are in ${OUT_DIR}/`);
  if (failures.length > 0) {
    console.log(`FAILED: ${failures.join('; ')}`);
    process.exitCode = 1;
  }
}

await main();
