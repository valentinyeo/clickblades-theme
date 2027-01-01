#!/usr/bin/env node
/**
 * Live storefront verification, on a real browser, on the real store.
 *
 * This runs on GitHub Actions (`ubuntu-latest`) through
 * `.github/workflows/verify-live.yml`, never on the shared VPS. It opens
 * Chromium at 390x844 as a phone and at 1440x900 as a desktop, unlocks the
 * storefront password when the shop still has one, binds the context to a
 * draft theme when one is asked for, and drives the paths a customer takes:
 *
 *   1. the home page loads all 82 makes, the announcement bar is one line, the
 *      header search icon is visible with its box still closed, the phone
 *      shows make, model, year and Find My Blades above the fold, and the
 *      page is 0px wider than the screen, with the `overflow-x: clip` backstop
 *      lifted so a clipped box can never pass as a fitting one;
 *   2. the hero finder walks make, model and the step 3 generation list, where
 *      every row is a real /search?car= link, and a row opens that car page;
 *   3. a popular quick-pick chip fills the make and model dropdowns and shows
 *      the same generation list, with no inline result card and no redirect;
 *   4. a year and a submit that name one car each open that car page;
 *   5. tapping the search icon opens and focuses the box, typing "Hilux" opens
 *      the header dropdown and the first result opens the Hilux ute page;
 *   6. a front-only car (Toyota Hilux ute) has no rear row in its blade drawing
 *      and one column on a phone, two on a desktop;
 *   7. the car photo the shop publishes under its CarImages key really loads,
 *      or the drawn silhouette stands in for it;
 *   8. the Installation Video tile opens the fitting guide and closes it again;
 *   9. a car with a rear wiper (Mazda CX-5) offers Front Only and Front + Rear
 *      on Standard Beam (never Rear Only), and switching to Spray Wiper while
 *      Front + Rear is selected resets the chooser to Front Only and hides the
 *      Rear row;
 *  10. clicking Add to cart on the Hilux posts /cart/add.js with HTTP 200,
 *      opens the drawer with the two real blades at $59.00, and clears the
 *      cart again so the next check starts empty;
 *  11. the warehouse pick slip on that car opens to its four column table and
 *      the phone page still fits the screen with it open.
 *
 * Every check prints PASS or FAIL, real screenshots land in
 * `.audit/verify-live/`, and the script exits non-zero when any check fails.
 *
 * Environment:
 *   STORE_URL                    defaults to https://click-blades-v0qnjz9h.myshopify.com
 *   SHOPIFY_STOREFRONT_PASSWORD  the shop password, from a GitHub Actions secret
 *   PREVIEW_THEME_ID             optional numeric draft theme id; when set, the
 *                                context is bound to that unpublished theme
 *                                before anything is measured
 */

import { mkdirSync, writeFileSync } from 'node:fs';

import { chromium } from 'playwright';

const STORE_URL = (process.env['STORE_URL'] ?? 'https://click-blades-v0qnjz9h.myshopify.com').replace(
  /\/+$/,
  '',
);
const STOREFRONT_PASSWORD = process.env['SHOPIFY_STOREFRONT_PASSWORD'] ?? '';
const PREVIEW_THEME_ID = (process.env['PREVIEW_THEME_ID'] ?? '').trim();
const DRAFT_THEME = /^\d+$/.test(PREVIEW_THEME_ID);

const OUT_DIR = '.audit/verify-live';
const FRONT_ONLY_CAR = '/search?car=toyota-hilux-2015-2026-ute';
const REAR_WIPER_CAR = '/search?car=mazda-cx-5-2017-2026-kf';

/** The 82 makes in the index plus the placeholder option the picker adds. */
const MAKE_OPTION_COUNT = 83;

/**
 * The lowest pixel a phone shows before any scroll once mobile Chrome's
 * address bar and toolbar are on screen, on a 390x844 viewport.
 */
const ABOVE_FOLD_PX = 660;

/** The whole car picker, which must sit above that fold on the phone. */
const ABOVE_FOLD_SELECTORS = [
  '[data-cb-finder] select[data-cb-make]',
  '[data-cb-finder] select[data-cb-model]',
  '[data-cb-finder] select[data-cb-year]',
  '[data-cb-finder] .cb-finder__submit',
];

/** One line of 12px text plus its padding; a second line would pass 50px. */
const ANNOUNCE_MAX_PX = 44;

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

/**
 * Visible boxes that must never reach past the right edge of the screen. The
 * broad scan in `layoutProblems` adds every section and card on top of these.
 * `.cb-compare` and `.cb-sizes__scroll` are the two boxes allowed to scroll
 * inside themselves, and only while they end on screen; their children are
 * skipped there by the scroller rule, not by being named here.
 */
const EDGE_SELECTORS = [
  '.cb-announce',
  '.cb-header',
  '.cb-header__inner',
  '.cb-header__actions',
  '.cb-header__search',
  '.cb-hero',
  '.cb-hero__pick',
  '.cb-trust-strip',
  '.cb-home-video',
  '.cb-home-video__frame',
  '.cb-editorial',
  '.cb-rain-slider',
  '.cb-guarantee',
  '.cb-reviews',
  '.cb-finder-card',
  '.cb-compare',
  '.cb-product',
  '.cb-vehicle-card',
  '.cb-pickslip',
  '.cb-pickslip-details',
  '.cb-sizes',
  '.cb-stage',
  '.cb-stage__thumbs',
  '.cb-spec-box',
  '.cb-buy__trust',
  '.cb-sticky-atc',
  '.cb-anatomy__stage',
  '.cb-feature-card',
  '.cb-prod-compare__scroll',
  '.cb-prod-guarantee__card',
  '.cb-footer',
];

/** Every line that lands in `report.txt`, in the order it happened. */
const reportLines = [];
let passes = 0;
const failures = [];

/**
 * Strip a credential before it reaches a log or a CI artifact. The CarImages key
 * rides in the photo URL as `?key=...`, and a failed image request logs that URL.
 */
function redactSecrets(text) {
  return String(text).replace(/([?&]key=)[^&\s"']*/gi, '$1REDACTED');
}

function check(name, ok, detail = '') {
  const suffix = detail === '' ? '' : ` (${redactSecrets(detail)})`;
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}${suffix}`;
  reportLines.push(line);
  console.log(line);
  if (ok) {
    passes += 1;
  } else {
    failures.push(name);
  }
}

/** A line of evidence that is not a pass or a fail, such as a skipped check. */
function note(line) {
  const safe = redactSecrets(line);
  reportLines.push(safe);
  console.log(safe);
}

/** One store URL. A draft theme id rides on the navigations this script drives. */
function storeUrl(path) {
  const url = new URL(path.startsWith('http') ? path : `${STORE_URL}${path}`);
  if (DRAFT_THEME) {
    url.searchParams.set('preview_theme_id', PREVIEW_THEME_ID);
  }
  return url.toString();
}

/** Shopify platform-only origins outside this theme's control (Shop Pay iframe & OTLP telemetry). */
const SHOPIFY_PLATFORM_NOISE_ORIGINS = [
  'https://shop.app/',
  'https://otlp-http-production.shopifysvc.com/',
];

function isShopifyPlatformUrl(url) {
  return SHOPIFY_PLATFORM_NOISE_ORIGINS.some((prefix) => url.startsWith(prefix));
}

/**
 * Console errors that belong strictly to Shopify's platform, never to this theme.
 *
 * On a password-protected dev store Shopify's Shop Pay iframe (shop.app) logs a
 * frame-ancestors CSP block plus a 403, and Shopify's OTLP metrics endpoint can
 * transiently return 503. Chromium sets console message.location().url to the
 * host page for "Failed to load resource" lines, so we judge by the actual HTTP
 * responses captured on page.on('response') for that exact status code.
 *
 * Every error from Click Blades, cdn.shopify.com, carimagesapi.com, or any
 * uncaught JS exception stays a hard failure.
 */
function isShopifyPlatformNoise(entry, httpErrors) {
  if (/Framing 'https:\/\/shop\.app\/' violates/.test(entry.text)) {
    return true;
  }
  const statusMatch = entry.text.match(/Failed to load resource: the server responded with a status of (\d+)/);
  if (statusMatch === null) {
    return false;
  }
  const status = Number(statusMatch[1]);
  const matching = httpErrors.filter((item) => item.status === status);
  return matching.length > 0 && matching.every((item) => isShopifyPlatformUrl(item.url));
}

/**
 * Remember every console error, uncaught exception and failed response a page
 * raises. Nothing is classified here: a response can arrive after the console
 * line it caused, so the split happens once the page has settled.
 */
function watchErrors(page) {
  const watched = { errors: [], failedUrls: [], httpErrors: [] };
  page.on('response', (response) => {
    if (response.status() >= 400) {
      watched.httpErrors.push({ status: response.status(), url: response.url() });
      watched.failedUrls.push(response.url());
    }
  });
  page.on('requestfailed', (request) => {
    const reason = request.failure()?.errorText ?? '';
    if (reason === 'net::ERR_ABORTED') {
      return;
    }
    watched.failedUrls.push(request.url());
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      watched.errors.push({ text: `console: ${message.text()}`, url: message.location()?.url ?? '' });
    }
  });
  page.on('pageerror', (error) => {
    watched.errors.push({ text: `pageerror: ${error.message}`, url: '' });
  });
  return watched;
}

/** Split what a page logged into Shopify's platform noise and real failures. */
function splitErrors(watched, from = 0) {
  const noise = [];
  const real = [];
  for (const entry of watched.errors.slice(from)) {
    if (isShopifyPlatformNoise(entry, watched.httpErrors)) {
      noise.push(redactSecrets(entry.text));
    } else {
      real.push(redactSecrets(entry.text));
    }
  }
  return { noise, real };
}

/** The CarImages key the layout published, empty when the shop has none. */
async function carImagesKey(page) {
  return page.evaluate(() => {
    const meta = document.querySelector('meta[name="cb-car-images-key"]');
    return meta instanceof HTMLMetaElement ? meta.content.trim() : '';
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

/**
 * Bind the whole context to the draft theme. Shopify sets a preview cookie from
 * the preview URL, so every later navigation, including a link the theme
 * renders itself, is served by that unpublished theme instead of the live one.
 */
async function bindDraftTheme(context) {
  if (!DRAFT_THEME) {
    return;
  }
  const page = await context.newPage();
  try {
    await page.goto(storeUrl('/'), { waitUntil: 'domcontentloaded' });
    note(`INFO BOUND the context to draft theme ${PREVIEW_THEME_ID} through ?preview_theme_id=`);
  } finally {
    await page.close();
  }
}

/** The theme Shopify says it served, when the shop exposes it at all. */
async function servedThemeId(page) {
  return page.evaluate(() => {
    const theme = window.Shopify?.theme;
    if (theme === undefined || theme === null || typeof theme !== 'object' || !('id' in theme)) {
      return '';
    }
    return String(theme.id);
  });
}

/**
 * How much wider than the screen the document is, and which boxes reach out.
 *
 * `html, body { overflow-x: clip }` in the stylesheet hides a box that is
 * genuinely too wide, so the clip is lifted on both elements first and put back
 * in `finally`. A page is only narrow when it is narrow with nothing clipped.
 */
async function layoutProblems(page) {
  return page.evaluate((selectors) => {
    const root = document.documentElement;
    const body = document.body;
    const previousRoot = root.style.overflowX;
    const previousBody = body.style.overflowX;

    const selectorFor = (element) => {
      const tag = element.tagName.toLowerCase();
      const first = typeof element.className === 'string' ? element.className.trim().split(/\s+/)[0] : '';
      return first === undefined || first === '' ? tag : `${tag}.${first}`;
    };
    /** True when an ancestor scrolls sideways on purpose, as `.cb-compare` does. */
    const scrollsInside = (element) => {
      for (let node = element.parentElement; node !== null; node = node.parentElement) {
        const overflow = getComputedStyle(node).overflowX;
        if (overflow === 'auto' || overflow === 'scroll') {
          return true;
        }
      }
      return false;
    };
    const skips = (element) => {
      const style = getComputedStyle(element);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        return true;
      }
      return element.getBoundingClientRect().width === 0;
    };

    try {
      root.style.overflowX = 'visible';
      body.style.overflowX = 'visible';

      const targets = new Set();
      for (const selector of selectors) {
        for (const element of document.querySelectorAll(selector)) {
          targets.add(element);
        }
      }
      // Every visible top-level section and card, not just the named hooks.
      for (const element of document.querySelectorAll('body > *, main > *, section, .cb-card')) {
        targets.add(element);
      }

      const offenders = [];
      for (const element of targets) {
        if (skips(element) || scrollsInside(element)) {
          continue;
        }
        const rect = element.getBoundingClientRect();
        if (rect.right > window.innerWidth + 1) {
          offenders.push(`${selectorFor(element)} right=${String(Math.round(rect.right))}`);
        }
      }

      // Two tables are allowed to scroll sideways, each inside its own box: the
      // comparison table, and the Sizes and SKUs table on a phone. The allowance
      // only holds while that box itself ends on screen, so a scroller can never
      // hide a box that is genuinely too wide.
      const ALLOWED_SCROLLERS = ['.cb-compare', '.cb-sizes__scroll'];
      const allowedScrollerFor = (element) => {
        for (const selector of ALLOWED_SCROLLERS) {
          const owner = element.closest(selector);
          if (owner !== null) {
            return owner;
          }
        }
        return null;
      };
      const sideScrollers = [];
      const allowedSideScrollers = [];
      for (const element of document.querySelectorAll('body *')) {
        const overflow = getComputedStyle(element).overflowX;
        if (overflow !== 'auto' && overflow !== 'scroll') {
          continue;
        }
        if (element.scrollWidth <= element.clientWidth + 2) {
          continue;
        }
        const line = `${selectorFor(element)} scrollWidth=${String(element.scrollWidth)} clientWidth=${String(element.clientWidth)}`;
        const owner = allowedScrollerFor(element);
        if (owner !== null) {
          const rect = owner.getBoundingClientRect();
          if (rect.left >= -1 && rect.right <= window.innerWidth + 1) {
            allowedSideScrollers.push(line);
            continue;
          }
        }
        sideScrollers.push(line);
      }

      return {
        scrollWidth: root.scrollWidth,
        bodyScrollWidth: body.scrollWidth,
        innerWidth: window.innerWidth,
        offenders,
        sideScrollers,
        allowedSideScrollers,
        unmasked: {
          root: getComputedStyle(root).overflowX,
          body: getComputedStyle(body).overflowX,
        },
      };
    } finally {
      root.style.overflowX = previousRoot;
      body.style.overflowX = previousBody;
    }
  }, EDGE_SELECTORS);
}

async function checkNoOverflow(page, label) {
  const layout = await layoutProblems(page);
  // A stylesheet with `!important` would put the clip back and quietly turn the
  // measurement below into a false pass, so the lift is itself a check.
  check(
    `${label}: the overflow-x clip is lifted before measuring`,
    layout.unmasked.root === 'visible' && layout.unmasked.body === 'visible',
    `html=${layout.unmasked.root} body=${layout.unmasked.body}`,
  );
  check(
    `${label}: no horizontal overflow`,
    layout.scrollWidth <= layout.innerWidth && layout.bodyScrollWidth <= layout.innerWidth,
    `scrollWidth=${String(layout.scrollWidth)} innerWidth=${String(layout.innerWidth)}`,
  );
  check(
    `${label}: every section, card and header box ends on screen`,
    layout.offenders.length === 0,
    layout.offenders.join(', '),
  );
  check(
    `${label}: only the comparison and sizes tables scroll sideways`,
    layout.sideScrollers.length === 0,
    layout.sideScrollers.join(', '),
  );
  if (layout.allowedSideScrollers.length > 0) {
    note(
      `INFO ${label}: a named table scrolls inside its own box on screen: ${layout.allowedSideScrollers.join(', ')}`,
    );
  }
}

async function isDiagramRowVisible(page, row) {
  const photoHost = page.locator('[data-cb-diagram-photos]');
  const photoHostVisible = (await photoHost.count()) > 0 && (await photoHost.first().isVisible());
  const photoRow = page.locator(`[data-cb-diagram-photo-row="${row}"]`);
  const box = page.locator(`[data-cb-diagram-row="${row}"]`);
  const photoCount = await photoRow.count();
  const boxCount = await box.count();

  if (photoHostVisible) {
    if (photoCount === 0) {
      return { visible: false, display: 'photo:missing' };
    }
    const display = await photoRow.first().evaluate((element) => getComputedStyle(element).display);
    if (await photoRow.first().isVisible()) {
      return { visible: true, display: `photo:${display}` };
    }
  }
  if (boxCount > 0) {
    const display = await box.first().evaluate((element) => getComputedStyle(element).display);
    if (await box.first().isVisible()) {
      return { visible: true, display: `svg:${display}` };
    }
    return { visible: false, display: `svg:${display}` };
  }
  if (photoCount > 0) {
    const display = await photoRow.first().evaluate((element) => getComputedStyle(element).display);
    return { visible: false, display: `photo:${display}` };
  }
  return { visible: false, display: 'missing' };
}

async function isRearRowVisible(page) {
  return isDiagramRowVisible(page, 'rear');
}

async function imageLoadState(page, selector) {
  await page
    .waitForFunction(
      (wanted) => {
        const image = document.querySelector(wanted);
        return image instanceof HTMLImageElement && image.complete;
      },
      selector,
      { timeout: 10000 },
    )
    .catch(() => {});
  return page.evaluate((wanted) => {
    const image = document.querySelector(wanted);
    if (!(image instanceof HTMLImageElement)) {
      return { found: false, visible: false, complete: false, naturalWidth: 0 };
    }
    const rect = image.getBoundingClientRect();
    const style = getComputedStyle(image);
    return {
      found: true,
      visible:
        !image.hidden &&
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        rect.width > 0 &&
        rect.height > 0,
      complete: image.complete,
      naturalWidth: image.naturalWidth,
    };
  }, selector);
}

async function verifyBladePhoto(page, label, vehicleName) {
  const state = await imageLoadState(page, '[data-cb-diagram-photos] img.cb-bladediagram__photo');
  check(
    `${label}: the ${vehicleName} Standard Beam blade photo is visible and loaded`,
    state.found && state.visible && state.complete && state.naturalWidth > 0,
    `found=${String(state.found)} visible=${String(state.visible)} complete=${String(state.complete)} naturalWidth=${String(state.naturalWidth)}`,
  );
}

async function verifyAdaptorPhoto(page, label, vehicleName) {
  const photo = page.locator('[data-cb-adaptor-photo]').first();
  if ((await photo.count()) > 0) {
    await photo.scrollIntoViewIfNeeded().catch(() => {});
  }
  const state = await imageLoadState(page, '[data-cb-adaptor-photo]');
  check(
    `${label}: the ${vehicleName} adaptor clip photo is visible and loaded`,
    state.found && state.visible && state.complete && state.naturalWidth > 0,
    `found=${String(state.found)} visible=${String(state.visible)} complete=${String(state.complete)} naturalWidth=${String(state.naturalWidth)}`,
  );
}

async function verifyInfographicImages(page, label, rootSelector, minimum, name) {
  const root = page.locator(rootSelector).first();
  const total = await root.locator('img').count();
  check(
    `${label} ${name}: all images are present`,
    total >= minimum,
    `${String(total)} image(s), expected at least ${String(minimum)}`,
  );
  if (total === 0) {
    return;
  }
  let allLoaded = true;
  const details = [];
  for (let index = 0; index < total; index += 1) {
    const image = root.locator('img').nth(index);
    await image.scrollIntoViewIfNeeded().catch(() => {});
    try {
      await image.evaluate(
        (element) =>
          new Promise((resolve) => {
            if (element.complete) {
              resolve();
              return;
            }
            const finish = () => resolve();
            element.addEventListener('load', finish, { once: true });
            element.addEventListener('error', finish, { once: true });
            setTimeout(finish, 10000);
          }),
      );
    } catch {
      // Read the real element state below so the failure names what happened.
    }
    const state = await image.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return {
        complete: element.complete,
        naturalWidth: element.naturalWidth,
        width: rect.width,
        height: rect.height,
      };
    });
    if (!state.complete || state.naturalWidth <= 0 || state.width <= 0 || state.height <= 0) {
      allLoaded = false;
    }
    details.push(
      `complete=${String(state.complete)} naturalWidth=${String(state.naturalWidth)} box=${String(Math.round(state.width))}x${String(Math.round(state.height))}`,
    );
  }
  check(`${label} ${name}: every image loads and renders`, allLoaded, details.join('; '));
}

async function verifyProductInfographics(page, label, vehicleName) {
  const anatomy = page.locator('[data-cb-anatomy-infographic]').first();
  const gallery = page.locator('[data-cb-feature-gallery]').first();
  const comparison = page.locator('[data-cb-product-comparison]').first();
  const guarantee = page.locator('[data-cb-product-guarantee]').first();
  const anatomyPresent = (await anatomy.count()) > 0 && (await anatomy.isVisible());
  const galleryPresent = (await gallery.count()) > 0 && (await gallery.isVisible());
  const comparisonPresent = (await comparison.count()) > 0 && (await comparison.isVisible());
  const guaranteePresent = (await guarantee.count()) > 0 && (await guarantee.isVisible());
  check(
    `${label} ${vehicleName}: anatomy, feature gallery, comparison and guarantee bands render`,
    anatomyPresent && galleryPresent && comparisonPresent && guaranteePresent,
    `anatomy=${String(anatomyPresent)} gallery=${String(galleryPresent)} comparison=${String(comparisonPresent)} guarantee=${String(guaranteePresent)}`,
  );
  if (!anatomyPresent || !galleryPresent || !comparisonPresent || !guaranteePresent) {
    return;
  }

  const anatomyHeading = ((await anatomy.locator('h2').first().textContent()) ?? '').trim();
  check(
    `${label} ${vehicleName}: anatomy infographic names the blade features`,
    anatomyHeading === 'What makes Click Blades superior',
    anatomyHeading,
  );
  const galleryHeading = ((await gallery.locator('h2').first().textContent()) ?? '').trim();
  check(
    `${label} ${vehicleName}: feature gallery names the Australian road benefits`,
    galleryHeading === 'Built for Australian roads',
    galleryHeading,
  );
  const comparisonHeading = ((await comparison.locator('h2').first().textContent()) ?? '').trim();
  check(
    `${label} ${vehicleName}: comparison band names the product advantage`,
    comparisonHeading === 'More than just wiper blades',
    comparisonHeading,
  );
  const guaranteeHeading = ((await guarantee.locator('h2').first().textContent()) ?? '').trim();
  check(
    `${label} ${vehicleName}: guarantee band names the risk-free promise`,
    guaranteeHeading === 'Try Click Blades risk free',
    guaranteeHeading,
  );

  const galleryImageCount = await gallery.locator('img').count();
  check(
    `${label} ${vehicleName}: feature gallery shows all six visuals`,
    galleryImageCount === 6,
    `${String(galleryImageCount)} image(s)`,
  );

  await anatomy.scrollIntoViewIfNeeded().catch(() => {});
  await verifyInfographicImages(page, label, '[data-cb-anatomy-infographic]', 1, 'anatomy infographic');
  await gallery.scrollIntoViewIfNeeded().catch(() => {});
  await verifyInfographicImages(page, label, '[data-cb-feature-gallery]', 6, 'feature gallery');

  const imagesKey = await carImagesKey(page);
  if (imagesKey !== '') {
    const featureCar = page.locator('[data-cb-feature-car-img]').first();
    await featureCar.scrollIntoViewIfNeeded().catch(() => {});
    try {
      await featureCar.evaluate(
        (element) =>
          new Promise((resolve) => {
            if (element.complete) {
              resolve();
              return;
            }
            const finish = () => resolve();
            element.addEventListener('load', finish, { once: true });
            element.addEventListener('error', finish, { once: true });
            setTimeout(finish, 10000);
          }),
      );
    } catch {
      // Read the real element state below so the failure names what happened.
    }
    const featureCarState = await page.evaluate(() => {
      const img = document.querySelector('[data-cb-feature-car-img]');
      const media = document.querySelector('[data-cb-feature-car-media]');
      const image = img instanceof HTMLImageElement ? img : null;
      return {
        found: image !== null,
        src: image?.getAttribute('src') ?? '',
        complete: image?.complete ?? false,
        naturalWidth: image?.naturalWidth ?? 0,
        carClass: media?.classList.contains('cb-feature-card__media--car') ?? false,
      };
    });
    check(
      `${label} ${vehicleName}: feature card shows the selected car photo at 640px`,
      featureCarState.found &&
        featureCarState.src.startsWith('https://carimagesapi.com/image') &&
        featureCarState.src.includes('width=640') &&
        featureCarState.complete &&
        featureCarState.naturalWidth > 0 &&
        featureCarState.carClass,
      `found=${String(featureCarState.found)} src=${featureCarState.src} complete=${String(featureCarState.complete)} naturalWidth=${String(featureCarState.naturalWidth)} class=${String(featureCarState.carClass)}`,
    );
  }
  if (vehicleName === 'Hilux' && page.viewportSize()?.width === 390) {
    const featureCarMedia = page.locator('[data-cb-feature-car-media]').first();
    await featureCarMedia.scrollIntoViewIfNeeded().catch(() => {});
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT_DIR}/hilux-feature-car-mobile-390.png` });
  }

  const boxes = await page.evaluate(() =>
    [
      ['[data-cb-product-comparison]', 'comparison band'],
      ['[data-cb-product-guarantee]', 'guarantee band'],
    ].map(([selector, name]) => {
      const element = document.querySelector(selector);
      if (element === null) {
        return { name, found: false, left: 0, right: 0, scrollWidth: 0, clientWidth: 0, innerWidth: window.innerWidth };
      }
      const rect = element.getBoundingClientRect();
      return {
        name,
        found: true,
        left: rect.left,
        right: rect.right,
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        innerWidth: window.innerWidth,
      };
    }),
  );
  for (const box of boxes) {
    check(
      `${label} ${vehicleName}: ${box.name} fits on screen without horizontal overflow`,
      box.found &&
        box.left >= -1 &&
        box.right <= box.innerWidth + 1 &&
        box.scrollWidth <= box.clientWidth + 1,
      `found=${String(box.found)} left=${String(Math.round(box.left))} right=${String(Math.round(box.right))} innerWidth=${String(box.innerWidth)} scrollWidth=${String(box.scrollWidth)} clientWidth=${String(box.clientWidth)}`,
    );
  }
  await checkNoOverflow(page, `${label} ${vehicleName} infographics`);
}

async function selectKitKey(page, key) {
  return page.evaluate((wanted) => {
    const select = document.querySelector('[data-cb-kit-select]');
    const option = select?.querySelector(`option[data-cb-kit-key="${wanted}"]`);
    if (!(select instanceof HTMLSelectElement) || !(option instanceof HTMLOptionElement)) {
      return null;
    }
    select.selectedIndex = option.index;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return select.options[select.selectedIndex]?.getAttribute('data-cb-kit-key') ?? null;
  }, key);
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

/**
 * Journey 2: the hero finder walks make, model and the step 3 generation list,
 * and a generation opens its own car page. Nothing stands in between: the
 * finder has no result card of its own, so the shopper never reads the same car
 * twice and never presses a second yellow button. Step 3 only exists once a
 * make and a model are chosen, and every row in it is a real link.
 */
/**
 * The header and the first screen as a shopper first sees them, scrolled to
 * the top with the makes loaded: a one-line announcement bar, the search icon
 * with its box still closed, and on the phone the whole picker, from the make
 * dropdown to Find My Blades, above the fold. The fold sits at
 * `ABOVE_FOLD_PX`, not at 844, because mobile Chrome's address bar and
 * toolbar take the rest of the screen.
 */
async function verifyHeaderAndFold(page, label, viewportName) {
  await page.evaluate(() => window.scrollTo(0, 0));
  const announceHeight = await page.evaluate(() => {
    const bar = document.querySelector('.cb-announce');
    return bar === null ? -1 : bar.getBoundingClientRect().height;
  });
  check(
    `${label}: the announcement bar is one line`,
    announceHeight > 0 && announceHeight <= ANNOUNCE_MAX_PX,
    `height=${String(Math.round(announceHeight))}px`,
  );

  const toggle = page.locator('[data-cb-header-search-toggle]').first();
  check(`${label}: the header search icon is visible`, await toggle.isVisible());
  check(
    `${label}: the header search box stays closed until the icon is tapped`,
    !(await page.locator('[data-cb-header-input]').first().isVisible()) &&
      (await toggle.getAttribute('aria-expanded')) === 'false',
  );

  if (viewportName !== 'mobile-390') {
    return;
  }
  const boxes = await page.evaluate((selectors) => {
    return selectors.map((selector) => {
      const element = document.querySelector(selector);
      if (!(element instanceof HTMLElement)) {
        return { selector, found: false, visible: false, top: 0, bottom: 0 };
      }
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        selector,
        found: true,
        visible: style.display !== 'none' && style.visibility !== 'hidden' && rect.height > 0,
        top: rect.top,
        bottom: rect.bottom,
      };
    });
  }, ABOVE_FOLD_SELECTORS);
  for (const box of boxes) {
    check(
      `${label}: ${box.selector} sits fully above the fold`,
      box.found && box.visible && box.top >= 0 && box.bottom <= ABOVE_FOLD_PX,
      box.found
        ? `top=${String(Math.round(box.top))} bottom=${String(Math.round(box.bottom))} fold=${String(ABOVE_FOLD_PX)}`
        : 'missing',
    );
  }
  await page.screenshot({ path: `${OUT_DIR}/home-fold-${viewportName}.png` });
}

/**
 * The brand logo and the hero photo really load, and the four-point trust strip
 * under the hero is on the page and fits the screen.
 */
async function verifyBrandHero(page, label) {
  for (const [name, selector] of [
    ['header logo', '.cb-header__logo'],
    ['hero photo', '.cb-hero__bg'],
  ]) {
    const image = await imageLoadState(page, selector);
    check(
      `${label}: the ${name} is visible and loaded`,
      image.visible && image.complete && image.naturalWidth > 0,
      `found=${String(image.found)} visible=${String(image.visible)} complete=${String(image.complete)} naturalWidth=${String(image.naturalWidth)}`,
    );
  }

  const strip = page.locator('[data-cb-trust-strip]').first();
  const stripVisible = (await strip.count()) > 0 && (await strip.isVisible());
  check(`${label}: the trust strip is visible`, stripVisible);
  if (!stripVisible) {
    return;
  }
  const box = await strip.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return {
      left: rect.left,
      right: rect.right,
      innerWidth: window.innerWidth,
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    };
  });
  check(
    `${label}: the trust strip has 0px overflow`,
    box.left >= 0 && box.right <= box.innerWidth && box.scrollWidth <= box.clientWidth,
    `left=${String(box.left)} right=${String(box.right)} innerWidth=${String(box.innerWidth)} scrollWidth=${String(box.scrollWidth)} clientWidth=${String(box.clientWidth)}`,
  );
}

/**
 * Homepage fit video: the 30-second installation clip sits below the hero car
 * finder with a real poster frame and a playable MP4 source on both viewports.
 */
async function verifyHomeVideo(page, label, viewportName) {
  const section = page.locator('[data-cb-home-video]').first();
  const sectionPresent = (await section.count()) > 0 && (await section.isVisible());
  check(`${label} home video: the section is visible`, sectionPresent);
  if (!sectionPresent) {
    return;
  }
  await section.scrollIntoViewIfNeeded().catch(() => {});
  await page.waitForTimeout(300);

  const state = await page.evaluate(() => {
    const sectionEl = document.querySelector('[data-cb-home-video]');
    const video = sectionEl?.querySelector('video');
    if (!(sectionEl instanceof HTMLElement) || !(video instanceof HTMLVideoElement)) {
      return { found: false };
    }
    const rect = video.getBoundingClientRect();
    const style = getComputedStyle(video);
    const mp4Source = video.querySelector('source[type="video/mp4"]');
    const anySource = mp4Source ?? video.querySelector('source');
    const sourceUrl =
      anySource?.getAttribute('src') || video.currentSrc || '';
    return {
      found: true,
      visible:
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        rect.width > 0 &&
        rect.height > 0,
      sourceUrl,
      canPlayMp4: video.canPlayType('video/mp4') !== '',
      poster: video.getAttribute('poster') ?? '',
    };
  });

  check(
    `${label} home video: the player is visible with an MP4 source and poster`,
    state.found &&
      state.visible &&
      /\.mp4(?:\?|$)/.test(state.sourceUrl ?? '') &&
      state.poster !== '',
    `found=${String(state.found)} visible=${String(state.visible)} source=${state.sourceUrl} poster=${state.poster}`,
  );
  if (!state.found) {
    return;
  }

  const posterLoaded = await page.evaluate(
    (posterUrl) =>
      new Promise((resolve) => {
        const image = new Image();
        let settled = false;
        const finish = (ok) => {
          if (settled) {
            return;
          }
          settled = true;
          resolve(ok);
        };
        image.onload = () => finish(image.naturalWidth > 0);
        image.onerror = () => finish(false);
        setTimeout(() => finish(image.complete && image.naturalWidth > 0), 10000);
        image.src = posterUrl;
      }),
    state.poster,
  );
  check(`${label} home video: the poster image loads`, posterLoaded, state.poster);

  if (state.canPlayMp4) {
    const metadata = await page.evaluate(() => {
      const sectionEl = document.querySelector('[data-cb-home-video]');
      const video = sectionEl?.querySelector('video');
      if (!(video instanceof HTMLVideoElement)) {
        return Promise.resolve({ readyState: 0, width: 0, height: 0 });
      }
      if (video.readyState === 0) {
        video.load();
      }
      return new Promise((resolve) => {
        const snapshot = () => ({
          readyState: video.readyState,
          width: video.videoWidth,
          height: video.videoHeight,
        });
        const ready = () =>
          video.readyState >= 1 && video.videoWidth > 0 && video.videoHeight > 0;
        if (ready()) {
          resolve(snapshot());
          return;
        }
        let settled = false;
        const finish = () => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(timer);
          video.removeEventListener('loadedmetadata', onLoaded);
          video.removeEventListener('error', finish);
          for (const source of video.querySelectorAll('source')) {
            source.removeEventListener('error', finish);
          }
          resolve(snapshot());
        };
        const timer = setTimeout(finish, 10000);
        const onLoaded = () => {
          if (ready()) {
            finish();
          }
        };
        video.addEventListener('loadedmetadata', onLoaded);
        video.addEventListener('error', finish);
        for (const source of video.querySelectorAll('source')) {
          source.addEventListener('error', finish);
        }
      });
    });
    check(
      `${label} home video: the video metadata loads with real dimensions`,
      metadata.readyState >= 1 && metadata.width > 0 && metadata.height > 0,
      `readyState=${String(metadata.readyState)} size=${String(metadata.width)}x${String(metadata.height)}`,
    );
  } else {
    let stream = {
      status: 0,
      contentType: '',
      contentLength: 0,
      contentRange: '',
      error: '',
    };
    try {
      const head = await fetch(state.sourceUrl, { method: 'HEAD' });
      let response = head;
      if (head.status === 405) {
        response = await fetch(state.sourceUrl, { headers: { Range: 'bytes=0-1' } });
      }
      const contentRange = response.headers.get('content-range') ?? '';
      const rangeMatch = /bytes\s+\d+-\d+\/(\d+)/i.exec(contentRange);
      const contentLength = Number(response.headers.get('content-length') ?? 0);
      const rangeSize = rangeMatch === null ? 0 : Number(rangeMatch[1]);
      stream = {
        status: response.status,
        contentType: (response.headers.get('content-type') ?? '').toLowerCase(),
        contentLength: contentLength > 0 ? contentLength : rangeSize,
        contentRange,
        error: '',
      };
      await response.body?.cancel().catch(() => {});
    } catch (error) {
      stream.error = String(error);
    }
    check(
      `${label} home video: the MP4 stream is reachable and valid`,
      (stream.status === 200 || stream.status === 206) &&
        stream.contentType.includes('video/mp4') &&
        stream.contentLength > 0,
      `status=${String(stream.status)} contentType=${stream.contentType || 'none'} length=${String(stream.contentLength)}${stream.error === '' ? '' : ` error=${stream.error}`}`,
    );
  }

  await section.scrollIntoViewIfNeeded().catch(() => {});
  await page.evaluate(() => {
    const element = document.querySelector('[data-cb-home-video]');
    if (element instanceof HTMLElement) {
      element.scrollIntoView({ block: 'center' });
    }
  });
  await page.waitForTimeout(200);
  await checkNoOverflow(page, `${label} home video`);
  await page.screenshot({ path: `${OUT_DIR}/home-video-${viewportName}.png` });
}

/**
 * Homepage story: the three photo splits load, the rain slider follows its range
 * input, the reviews band is on the page and nothing scrolls sideways.
 */
async function verifyHomeStory(page, label, viewportName) {
  const slider = page.locator('[data-cb-rain-slider]').first();
  const sliderVisible = (await slider.count()) > 0 && (await slider.isVisible());
  check(`${label} home story: the rain slider is visible`, sliderVisible);
  if (sliderVisible) {
    await slider.scrollIntoViewIfNeeded().catch(() => {});
    const wipe = await slider.evaluate((root) => {
      const range = root.querySelector('[data-cb-rain-range]');
      const worn = root.querySelector('.cb-rain-slider__worn');
      if (!(range instanceof HTMLInputElement) || worn === null) {
        return null;
      }
      const original = range.value;
      const moveTo = (value) => {
        range.value = value;
        range.dispatchEvent(new Event('input', { bubbles: true }));
        return {
          position: root.style.getPropertyValue('--cb-wipe-pos').trim(),
          clip: getComputedStyle(worn).clipPath,
        };
      };
      const low = moveTo('20');
      const high = moveTo('80');
      moveTo(original);
      return { low, high };
    });
    check(
      `${label} home story: moving the range moves the wipe`,
      wipe !== null &&
        wipe.low.position === '20%' &&
        wipe.high.position === '80%' &&
        wipe.low.clip !== wipe.high.clip,
      JSON.stringify(wipe),
    );
  }

  // The rain photo is drawn twice, worn and clear, so three photos are four images.
  await verifyInfographicImages(page, label, '[data-cb-editorial]', 4, 'home story photos');

  const reviews = page.locator('[data-cb-home-reviews]').first();
  check(
    `${label} home story: the reviews band is visible`,
    (await reviews.count()) > 0 && (await reviews.isVisible()),
  );
  await checkNoOverflow(page, `${label} home story`);
  if (sliderVisible) {
    await slider.scrollIntoViewIfNeeded().catch(() => {});
    await page.screenshot({ path: `${OUT_DIR}/home-story-${viewportName}.png` });
  }
}

async function verifyHeroFinder(page, label) {
  const root = page.locator('[data-cb-finder]').first();
  if ((await root.count()) === 0) {
    check(`${label} home: the hero finder is on the page`, false, 'no [data-cb-finder]');
    return;
  }

  await root.locator('select[data-cb-make]').selectOption('Toyota');
  try {
    await page.waitForFunction(
      () => document.querySelectorAll('[data-cb-finder] select[data-cb-model] option').length > 1,
      undefined,
      { timeout: 15000 },
    );
  } catch {
    // Counted below so the failure names the real number.
  }
  const modelsLoaded = await page.evaluate(
    () => document.querySelectorAll('[data-cb-finder] select[data-cb-model] option').length - 1,
  );
  check(`${label} home: picking Toyota fills the model list`, modelsLoaded > 0, `${String(modelsLoaded)} models`);

  await root.locator('select[data-cb-model]').selectOption('Hilux');
  try {
    await page.waitForFunction(
      () => document.querySelectorAll('[data-cb-year-visual] [data-cb-generation]').length > 0,
      undefined,
      { timeout: 15000 },
    );
  } catch {
    // Counted below so the failure names the real number.
  }
  const yearVisual = root.locator('[data-cb-year-visual]');
  const yearVisualVisible = (await yearVisual.count()) > 0 && (await yearVisual.first().isVisible());
  const rows = await page.evaluate(() =>
    [...document.querySelectorAll('[data-cb-year-visual] [data-cb-generation]')].map((row) => ({
      tag: row.tagName,
      href: row.getAttribute('href') ?? '',
    })),
  );
  check(
    `${label} home: step 3 lists the four Hilux generations`,
    yearVisualVisible && rows.length === 4,
    `visible=${String(yearVisualVisible)} rows=${String(rows.length)}`,
  );
  check(
    `${label} home: every generation row is a real /search?car= link`,
    rows.length > 0 && rows.every((row) => row.tag === 'A' && /\/search\?car=/.test(row.href)),
    rows.map((row) => `${row.tag} ${row.href}`).join(' | '),
  );
  check(
    `${label} home: the finder draws no inline result card`,
    (await page.locator('[data-cb-result]').count()) === 0,
    'a [data-cb-result] panel is still on the page',
  );

  const wanted = page
    .locator('[data-cb-year-visual] [data-cb-generation="toyota-hilux-2015-2026-ute"]')
    .first();
  try {
    await Promise.all([
      page.waitForURL(/\/search\?car=toyota-hilux-2015-2026-ute/, { timeout: 30000 }),
      wanted.click({ timeout: 15000 }),
    ]);
  } catch (error) {
    check(`${label} home: the 2015-2026 Hilux row opens its car page`, false, String(error));
    return;
  }
  check(
    `${label} home: the 2015-2026 Hilux row opens its car page`,
    /\/search\?car=toyota-hilux-2015-2026-ute/.test(page.url()),
    page.url(),
  );
}

/**
 * Journey 3: a popular chip fills both dropdowns and shows the same step 3
 * list, with no inline result card and no redirect. A year shared by several
 * bodies narrows the list instead of opening one at random.
 */
async function verifyQuickPickChip(page, label) {
  const chip = page.locator('[data-cb-chip][data-cb-make="Ford"][data-cb-model="Ranger"]').first();
  if ((await chip.count()) === 0) {
    check(`${label} home: the Ford Ranger quick-pick chip is on the page`, false, 'no matching chip');
    return;
  }
  try {
    await chip.scrollIntoViewIfNeeded();
    await chip.click({ timeout: 15000 });
  } catch (error) {
    check(`${label} home: the popular chip can be pressed`, false, String(error));
    return;
  }
  try {
    await page.waitForFunction(
      () => {
        const make = document.querySelector('[data-cb-finder] select[data-cb-make]');
        const model = document.querySelector('[data-cb-finder] select[data-cb-model]');
        return (
          make instanceof HTMLSelectElement &&
          model instanceof HTMLSelectElement &&
          make.value === 'Ford' &&
          model.value === 'Ranger'
        );
      },
      undefined,
      { timeout: 15000 },
    );
  } catch {
    // Read below so the failure names the values the page really shows.
  }
  const selected = await page.evaluate(() => {
    const make = document.querySelector('[data-cb-finder] select[data-cb-make]');
    const model = document.querySelector('[data-cb-finder] select[data-cb-model]');
    return {
      make: make instanceof HTMLSelectElement ? make.value : '',
      model: model instanceof HTMLSelectElement ? model.value : '',
    };
  });
  check(
    `${label} home: the Ford Ranger chip fills make and model`,
    selected.make === 'Ford' && selected.model === 'Ranger',
    `make=${selected.make} model=${selected.model}`,
  );

  const generations = await page.locator('[data-cb-year-visual] [data-cb-generation]').count();
  const listVisible = await page.locator('[data-cb-year-visual]').first().isVisible();
  check(
    `${label} home: the chip shows every Ranger generation and stays on the home page`,
    listVisible && generations === 8 && new URL(page.url()).pathname === '/',
    `visible=${String(listVisible)} rows=${String(generations)} url=${page.url()}`,
  );
  check(
    `${label} home: the chip draws no inline result card`,
    (await page.locator('[data-cb-result]').count()) === 0,
    'a [data-cb-result] panel is still on the page',
  );

  // Four Rangers span 2022, so the year narrows the list instead of guessing.
  try {
    await page
      .locator('[data-cb-finder] select[data-cb-year]')
      .first()
      .selectOption('2022', { timeout: 15000 });
    await page.waitForFunction(
      () => document.querySelectorAll('[data-cb-year-visual] [data-cb-generation]').length === 4,
      undefined,
      { timeout: 15000 },
    );
  } catch {
    // Read below so the failure names what really happened.
  }
  const narrowed = await page.locator('[data-cb-year-visual] [data-cb-generation]').count();
  check(
    `${label} home: a year shared by four Rangers narrows the list instead of opening one`,
    narrowed === 4 && new URL(page.url()).pathname === '/',
    `rows=${String(narrowed)} url=${page.url()}`,
  );
}

/**
 * Journey 4: the year picker and "Find My Blades" open the car page when the
 * choice names exactly one car. Hyundai i30 2019 is one generation, and an Alfa
 * Romeo Giulia has only one generation at all, so no year is needed.
 */
async function verifyFinderSubmit(page, label) {
  let root = page.locator('[data-cb-finder]').first();
  if ((await root.count()) === 0) {
    check(`${label} home: the hero finder is on the page`, false, 'no [data-cb-finder]');
    return;
  }

  try {
    await root.locator('select[data-cb-make]').selectOption('Hyundai');
    await root.locator('select[data-cb-model]').selectOption('i30');
    await Promise.all([
      page.waitForURL(/\/search\?car=hyundai-i30-2017-2026-pd-hatch/, { timeout: 30000 }),
      root.locator('select[data-cb-year]').selectOption('2019', { timeout: 15000 }),
    ]);
  } catch (error) {
    check(`${label} home: picking the 2019 i30 year opens its car page`, false, String(error));
  }
  check(
    `${label} home: picking the 2019 i30 year opens its car page`,
    /\/search\?car=hyundai-i30-2017-2026-pd-hatch/.test(page.url()),
    page.url(),
  );

  await page.goto(storeUrl('/'), { waitUntil: 'domcontentloaded' });
  root = page.locator('[data-cb-finder]').first();
  try {
    await root.locator('select[data-cb-make]').selectOption('Alfa Romeo');
    await root.locator('select[data-cb-model]').selectOption('Giulia');
    await Promise.all([
      page.waitForURL(/\/search\?car=alfa-romeo-giulia-2016-2023/, { timeout: 30000 }),
      root.locator('.cb-finder__submit').click({ timeout: 15000 }),
    ]);
  } catch (error) {
    check(`${label} home: Find My Blades opens the one car it names`, false, String(error));
  }
  check(
    `${label} home: Find My Blades opens the one car it names`,
    /\/search\?car=alfa-romeo-giulia-2016-2023/.test(page.url()),
    page.url(),
  );
}

/**
 * Journey 6: the car photo. The shop publishes its CarImages key in a meta tag;
 * with no key the theme draws a silhouette instead, so there is nothing to load.
 */
async function verifyCarPhoto(page, label) {
  const key = await carImagesKey(page);
  if (key === '') {
    note(`SKIP ${label}: car photo not requested, cb-car-images-key is empty so the silhouette is shown`);
    return;
  }

  const tile = page.locator('.cb-vehicle-card .cb-car-thumb').first();
  if ((await tile.count()) === 0) {
    check(`${label}: the vehicle card carries a car photo tile`, false, 'no .cb-vehicle-card .cb-car-thumb');
    return;
  }
  await tile.scrollIntoViewIfNeeded();

  let photo = null;
  try {
    await page.waitForSelector('.cb-vehicle-card .cb-car-thumb img', { state: 'attached', timeout: 10000 });
    await page.waitForFunction(
      () => {
        const image = document.querySelector('.cb-vehicle-card .cb-car-thumb img');
        return image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0;
      },
      undefined,
      { timeout: 15000 },
    );
  } catch {
    // Read actual DOM state below so the failure message shows why it did not finish.
  }
  photo = await page.evaluate(() => {
    const image = document.querySelector('.cb-vehicle-card .cb-car-thumb img');
    if (!(image instanceof HTMLImageElement)) {
      return null;
    }
    return { complete: image.complete, naturalWidth: image.naturalWidth, src: image.currentSrc || image.src };
  });
  check(
    `${label}: the live car photo loads from the CarImages key`,
    photo !== null && photo.complete && photo.naturalWidth > 0,
    photo === null
      ? 'no photo element, the theme swapped in the silhouette'
      : `complete=${String(photo.complete)} naturalWidth=${String(photo.naturalWidth)} src=${photo.src}`,
  );
}

/** Journey 7: the fitting guide opens from the tile and closes cleanly. */
async function verifyInstallationVideo(page, label) {
  const opener = page.locator('[data-cb-video-open]').first();
  const modal = page.locator('[data-cb-video-modal]').first();
  if ((await opener.count()) === 0 || (await modal.count()) === 0) {
    check(`${label}: the Installation Video tile and its modal are on the page`, false, 'missing hook');
    return;
  }

  try {
    await opener.scrollIntoViewIfNeeded();
    await opener.click({ timeout: 15000 });
    await modal.waitFor({ state: 'visible', timeout: 10000 });
  } catch (error) {
    check(`${label}: the Installation Video tile opens the fitting guide`, false, String(error));
    return;
  }
  const steps = await modal.locator('[data-cb-fitting-steps] li').count();
  check(
    `${label}: the Fitting Guide tile opens the fitting guide`,
    steps >= 3,
    `${String(steps)} steps`,
  );
  const competitorFrames = await modal
    .locator('iframe[src*="youtube"], iframe[src*="youtu.be"], iframe[src*="uniwiper"]')
    .count();
  check(
    `${label}: the Fitting Guide modal embeds no competitor video`,
    competitorFrames === 0,
    `${String(competitorFrames)} competitor iframe(s)`,
  );

  let closed = false;
  try {
    await page.locator('[data-cb-video-close]').first().click({ timeout: 10000 });
    await modal.waitFor({ state: 'hidden', timeout: 10000 });
    closed = true;
  } catch {
    closed = false;
  }
  check(`${label}: the fitting guide closes cleanly`, closed);
}


/** Journey 9: the buy box is clean for shoppers, with no warehouse pick slip preview. */
async function verifyPickSlipHidden(page, label) {
  const count = await page.locator('.cb-pickslip-details').count();
  check(
    `${label} CX-5 pick slip hidden: no warehouse pick slip on the customer page`,
    count === 0,
    `${String(count)} found`,
  );
  const bodyText = await page.locator('body').innerText();
  const hasPreviewText = bodyText.includes('Warehouse pick slip preview');
  check(
    `${label} CX-5 pick slip hidden: buy box text has no warehouse pick slip jargon`,
    !hasPreviewText,
    hasPreviewText ? 'found "Warehouse pick slip preview"' : 'clean',
  );
}

/** The product page reviews band shows on both sizes and never widens the page. */
async function verifyProductReviews(page, label) {
  const reviews = page.locator('[data-cb-product-reviews]').first();
  check(
    `${label} Hilux reviews: the reviews band is visible`,
    (await reviews.count()) > 0 && (await reviews.isVisible()),
  );
  await reviews.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
  await checkNoOverflow(page, `${label} Hilux reviews`);
}

/**
 * The sticky Add to cart bar: hidden while the main button is on screen, shown
 * with the live price once that button is above it, and never on a desktop.
 */
async function verifyStickyAddToCart(page, label, viewportName) {
  const bar = page.locator('[data-cb-sticky-atc]').first();
  const addButton = page.locator('[data-cb-add]').first();
  const reaches = (state) =>
    bar.waitFor({ state, timeout: 5000 }).then(
      () => true,
      () => false,
    );

  check(`${label} Hilux sticky bar: the page carries one bar`, (await bar.count()) === 1);
  await addButton.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
  check(`${label} Hilux sticky bar: hidden while Add to cart is on screen`, await reaches('hidden'));

  await addButton.evaluate((button) => {
    window.scrollBy(0, button.getBoundingClientRect().bottom + 200);
  });
  if (viewportName.startsWith('mobile')) {
    check(`${label} Hilux sticky bar: shows once Add to cart is above the screen`, await reaches('visible'));
    const price = ((await bar.locator('[data-cb-sticky-price]').textContent()) ?? '').trim();
    check(`${label} Hilux sticky bar: the price reads $59.00`, price === '$59.00', `price=${price}`);
    await checkNoOverflow(page, `${label} Hilux sticky bar`);
    await page.screenshot({ path: `${OUT_DIR}/hilux-sticky-${viewportName}.png` });
  } else {
    await page.waitForTimeout(400);
    check(`${label} Hilux sticky bar: never shows on a desktop`, !(await bar.isVisible()));
  }

  await addButton.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
  check(`${label} Hilux sticky bar: hides again back at Add to cart`, await reaches('hidden'));
}

/**
 * Live Add to cart proof on the Hilux: a bound car must POST /cart/add.js with
 * HTTP 200, open the drawer with the two real blades at $59.00, then clear the
 * cart so every later check starts empty.
 */
async function verifyHiluxAddToCart(page, label, viewportName) {
  const addButton = page.locator('[data-cb-add]').first();
  const ready = await addButton
    .evaluate((button) => ({
      text: (button.textContent ?? '').trim(),
      disabled: button.disabled,
    }))
    .catch((error) => ({ text: '', disabled: true, error: String(error) }));
  check(
    `${label} Hilux cart: Add to cart is live and enabled`,
    ready.text === 'Add to cart' && !ready.disabled,
    `text=${ready.text} disabled=${String(ready.disabled)}`,
  );

  let addResponse = null;
  let postedItems = -1;
  try {
    [addResponse] = await Promise.all([
      page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === '/cart/add.js' &&
          response.request().method() === 'POST',
        { timeout: 20000 },
      ),
      addButton.click({ timeout: 15000 }),
    ]);
    try {
      const body = addResponse.request().postDataJSON();
      postedItems = Array.isArray(body?.items) ? body.items.length : -1;
    } catch {
      postedItems = -1;
    }
  } catch (error) {
    check(`${label} Hilux cart: clicking Add to cart posts /cart/add.js`, false, String(error));
  }
  const status = addResponse === null ? 0 : addResponse.status();
  check(
    `${label} Hilux cart: /cart/add.js answers HTTP 200 for the two real blades`,
    status === 200 && postedItems === 2,
    `status=${String(status)} items=${String(postedItems)}`,
  );

  try {
    await page.waitForFunction(
      () => {
        const drawer = document.querySelector('[data-cb-drawer]');
        if (!(drawer instanceof HTMLElement) || drawer.hasAttribute('hidden')) {
          return false;
        }
        const lines = drawer.querySelectorAll('[data-cb-drawer-lines] .cb-line').length;
        const subtotal =
          drawer.querySelector('[data-cb-drawer-subtotal]')?.textContent?.trim() ?? '';
        return lines === 2 && subtotal === '$59.00';
      },
      undefined,
      { timeout: 20000 },
    );
  } catch {
    // Read the real drawer state below so the failure names what happened.
  }
  const drawerState = await page.evaluate(() => {
    const drawer = document.querySelector('[data-cb-drawer]');
    const lines =
      drawer === null ? [] : [...drawer.querySelectorAll('[data-cb-drawer-lines] .cb-line')];
    const textOf = (node) => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
    return {
      open:
        drawer instanceof HTMLElement &&
        !drawer.hasAttribute('hidden') &&
        drawer.getAttribute('aria-hidden') === 'false' &&
        drawer.classList.contains('cb-drawer--open'),
      lineCount: lines.length,
      subtotal: textOf(drawer?.querySelector('[data-cb-drawer-subtotal]')),
      titles: lines.map((line) => textOf(line.querySelector('.cb-line__title'))),
      cartCount: [...document.querySelectorAll('[data-cb-cart-count]')]
        .map((badge) => textOf(badge))
        .join(''),
    };
  });
  const titles = drawerState.titles.join(' | ');
  check(
    `${label} Hilux cart: the drawer opens with the two real Hilux blades`,
    drawerState.open &&
      drawerState.lineCount === 2 &&
      drawerState.titles.some((title) => title.includes('22 in')) &&
      drawerState.titles.some((title) => title.includes('16 in')),
    `open=${String(drawerState.open)} lines=${String(drawerState.lineCount)} titles=${titles}`,
  );
  check(
    `${label} Hilux cart: the drawer total is $59.00 for 2 items`,
    drawerState.subtotal === '$59.00' && drawerState.cartCount === '2',
    `subtotal=${drawerState.subtotal} cartCount=${drawerState.cartCount}`,
  );
  await page.screenshot({
    path: `${OUT_DIR}/hilux-cart-drawer-${viewportName}.png`,
    fullPage: false,
  });

  const cleared = await page
    .evaluate(async () => {
      const clearResponse = await fetch('/cart/clear.js', {
        method: 'POST',
        headers: { Accept: 'application/json' },
      });
      const cartResponse = await fetch('/cart.js', { headers: { Accept: 'application/json' } });
      const cart = cartResponse.ok ? await cartResponse.json() : null;
      return {
        clearOk: clearResponse.ok,
        clearStatus: clearResponse.status,
        cartOk: cartResponse.ok,
        itemCount: typeof cart?.item_count === 'number' ? cart.item_count : -1,
      };
    })
    .catch((error) => ({
      clearOk: false,
      clearStatus: 0,
      cartOk: false,
      itemCount: -1,
      error: String(error),
    }));
  check(
    `${label} Hilux cart: /cart/clear.js leaves the cart empty`,
    cleared.clearOk && cleared.cartOk && cleared.itemCount === 0,
    `status=${String(cleared.clearStatus)} itemCount=${String(cleared.itemCount)}`,
  );

  try {
    await page.locator('[data-cb-drawer] .cb-drawer__close').first().click({ timeout: 10000 });
    await page.locator('[data-cb-drawer]').first().waitFor({ state: 'hidden', timeout: 10000 });
  } catch {
    // The next page load replaces the drawer anyway.
  }
}

async function openCarPage(page, watched, path, label, screenshot) {
  const from = watched.errors.length;
  await page.goto(storeUrl(path), { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-cb-car-preview-host]:not([hidden])', { timeout: 30000 });
  await page.waitForSelector('[data-cb-kit-title]', { timeout: 30000 });
  await page.waitForFunction(
    () => {
      const title = document.querySelector('[data-cb-kit-title]');
      return title !== null && (title.textContent ?? '').trim().length > 0;
    },
    undefined,
    { timeout: 30000 },
  );
  // The screenshot is the proof a shopper sees their own car, so give the
  // primary vehicle-card photo its chance to load first. It is the eager one,
  // and it is the only photo loaded before anyone scrolls. A photo that never
  // arrives is reported by verifyCarPhoto, not swallowed here.
  const key = await carImagesKey(page);
  if (key !== '') {
    try {
      await page.waitForFunction(
        () => {
          const image = document.querySelector('.cb-vehicle-card .cb-car-thumb img');
          return image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0;
        },
        undefined,
        { timeout: 15000 },
      );
    } catch {
      note(
        `INFO ${label}: the primary car photo was still loading when ${screenshot} was taken; verifyCarPhoto reports why`,
      );
    }
  }
  await page.waitForTimeout(400);
  await checkNoOverflow(page, label);
  await page.screenshot({ path: `${OUT_DIR}/${screenshot}`, fullPage: true });
  const raised = splitErrors(watched, from).real;
  check(`${label}: no console error or uncaught exception`, raised.length === 0, raised.join(' | '));
}

async function verifyViewport(context, viewportName) {
  const page = await context.newPage();
  const label = viewportName === 'mobile-390' ? 'phone 390x844' : 'desktop 1440x900';
  const watched = watchErrors(page);

  // 1. Home page: the finder, the header search and a page that fits the screen.
  await page.goto(storeUrl('/'), { waitUntil: 'domcontentloaded' });
  const served = await servedThemeId(page);
  note(`INFO ${label}: theme Shopify reports = ${served === '' ? 'not exposed by this shop' : served}`);
  if (DRAFT_THEME && served !== '') {
    check(
      `${label}: the draft theme ${PREVIEW_THEME_ID} really answered`,
      served === PREVIEW_THEME_ID,
      `served=${served}`,
    );
  }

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
  await verifyHeaderAndFold(page, label, viewportName);
  await verifyBrandHero(page, label);
  await verifyHomeVideo(page, label, viewportName);
  await verifyHomeStory(page, label, viewportName);
  const oosMeta = await page.evaluate(() => {
    const read = (name) => {
      const meta = document.querySelector(`meta[name="${name}"]`);
      return meta instanceof HTMLMetaElement ? meta.getAttribute('content') : null;
    };
    return {
      cars: read('cb-oos-cars'),
      skus: read('cb-oos-skus'),
      note: read('cb-oos-note'),
    };
  });
  check(
    `${label}: the theme publishes the out-of-stock meta tags`,
    oosMeta.cars !== null &&
      oosMeta.skus !== null &&
      oosMeta.note !== null &&
      !oosMeta.cars.includes('\n') &&
      !oosMeta.skus.includes('\n'),
    `cars=${oosMeta.cars === null ? 'missing' : 'present'} skus=${oosMeta.skus === null ? 'missing' : 'present'} note=${oosMeta.note === null ? 'missing' : 'present'}`,
  );
  await checkNoOverflow(page, `${label} home`);
  await page.screenshot({ path: `${OUT_DIR}/home-${viewportName}.png`, fullPage: true });

  // 2. The hero finder walks make, model and generation, then opens the car page.
  await verifyHeroFinder(page, label);

  // 3. Back on the home page: a popular chip fills make and model and shows the
  //    same step 3 list, with no inline result card and no sideways scroll.
  await page.goto(storeUrl('/'), { waitUntil: 'domcontentloaded' });
  await verifyQuickPickChip(page, label);
  await checkNoOverflow(page, `${label} home with a generation list`);
  const homeErrors = splitErrors(watched).real;
  check(
    `${label} home: no console error or uncaught exception`,
    homeErrors.length === 0,
    homeErrors.join(' | '),
  );

  // 4. A year and a submit that name one car each open that car page.
  const beforeFinder = watched.errors.length;
  await verifyFinderSubmit(page, label);
  const finderErrors = splitErrors(watched, beforeFinder).real;
  check(
    `${label} finder: no console error or uncaught exception`,
    finderErrors.length === 0,
    finderErrors.join(' | '),
  );
  await page.goto(storeUrl('/'), { waitUntil: 'domcontentloaded' });

  // 5. Header search: tap the icon, verify zero page jump, type Hilux, open the
  //    dropdown, follow the first result.
  const beforeSearch = watched.errors.length;
  const searchInput = page.locator('[data-cb-header-input]').first();
  const mainTopBefore = await page.evaluate(
    () => document.querySelector('main')?.getBoundingClientRect().top ?? 0,
  );
  await page.locator('[data-cb-header-search-toggle]').first().click();
  const mainTopAfter = await page.evaluate(
    () => document.querySelector('main')?.getBoundingClientRect().top ?? 0,
  );
  check(
    `${label}: opening the header search overlay causes 0px page jump`,
    Math.abs(mainTopAfter - mainTopBefore) < 1,
    `before=${String(Math.round(mainTopBefore))} after=${String(Math.round(mainTopAfter))}`,
  );
  const opened = await page.evaluate(() => {
    const input = document.querySelector('[data-cb-header-input]');
    const toggle = document.querySelector('[data-cb-header-search-toggle]');
    return {
      focused: input !== null && document.activeElement === input,
      expanded: toggle === null ? 'missing' : toggle.getAttribute('aria-expanded'),
    };
  });
  check(
    `${label}: tapping the search icon opens and focuses the search box`,
    (await searchInput.isVisible()) && opened.focused && opened.expanded === 'true',
    `focused=${String(opened.focused)} aria-expanded=${String(opened.expanded)}`,
  );
  await searchInput.fill('Hilux');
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
    const landed = new URL(page.url());
    // The newest Hilux ute ranks first for "Hilux"; a draft theme cookie never
    // adds query parameters to the car link itself.
    searchWorked = `${landed.pathname}${landed.search}` === FRONT_ONLY_CAR;
    landedOn = page.url();
  } catch (error) {
    check(`${label}: the header search opens a car page`, false, String(error));
  }
  check(`${label}: the first search result lands on ${FRONT_ONLY_CAR}`, searchWorked, landedOn);
  const searchErrors = splitErrors(watched, beforeSearch).real;
  check(
    `${label} header search: no console error or uncaught exception`,
    searchErrors.length === 0,
    searchErrors.join(' | '),
  );

  // 6, 7 and 8. Front-only car: no stray Rear row, the right column count, a
  // real car photo and a fitting guide that opens and shuts.
  await openCarPage(
    page,
    watched,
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
  const driverBladePath = await page.evaluate(
    () => document.querySelector('[data-cb-diagram-beam="driver"]')?.getAttribute('d') ?? '',
  );
  check(
    `${label}: the curved beam wiper blade SVG draws the driver blade`,
    driverBladePath.includes('Q'),
    driverBladePath === '' ? 'missing path' : `${String(driverBladePath.length)} chars`,
  );
  const visibleFaqs = await page.evaluate(() =>
    [...document.querySelectorAll('.cb-faq')].filter((el) => {
      const style = getComputedStyle(el);
      return style.display !== 'none' && style.visibility !== 'hidden' && el.getBoundingClientRect().height > 0;
    }).length,
  );
  check(
    `${label}: the live car page shows exactly one FAQ section`,
    visibleFaqs === 1,
    `${String(visibleFaqs)} visible`,
  );
  if (viewportName === 'mobile-390') {
    await page.evaluate(() => window.scrollTo(0, 0));
    const productFold = await page.evaluate(() => {
      const box = (selector) => {
        const el = document.querySelector(selector);
        if (!(el instanceof HTMLElement)) {
          return null;
        }
        const rect = el.getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom, height: rect.height };
      };
      return {
        card: box('.cb-vehicle-card'),
        title: box('[data-cb-kit-title]'),
        visual: box('.cb-product__visual'),
        purchase: box('.cb-product__purchase'),
      };
    });
    check(
      `${label}: the mobile car card sits above the fold`,
      productFold.card !== null && productFold.card.top >= 0 && productFold.card.bottom <= ABOVE_FOLD_PX,
      productFold.card === null
        ? 'missing'
        : `top=${String(Math.round(productFold.card.top))} bottom=${String(Math.round(productFold.card.bottom))} fold=${String(ABOVE_FOLD_PX)}`,
    );
    check(
      `${label}: the mobile product H1 sits above the fold`,
      productFold.title !== null && productFold.title.top >= 0 && productFold.title.bottom <= ABOVE_FOLD_PX,
      productFold.title === null
        ? 'missing'
        : `top=${String(Math.round(productFold.title.top))} bottom=${String(Math.round(productFold.title.bottom))} fold=${String(ABOVE_FOLD_PX)}`,
    );
    check(
      `${label}: mobile product order is Car Card -> H1 -> Stage -> Purchase`,
      productFold.card !== null &&
        productFold.title !== null &&
        productFold.visual !== null &&
        productFold.purchase !== null &&
        productFold.card.top < productFold.title.top &&
        productFold.title.top < productFold.visual.top &&
        productFold.visual.top < productFold.purchase.top,
      `card=${String(Math.round(productFold.card?.top ?? -1))} title=${String(Math.round(productFold.title?.top ?? -1))} visual=${String(Math.round(productFold.visual?.top ?? -1))} purchase=${String(Math.round(productFold.purchase?.top ?? -1))}`,
    );
  }
  const stageGeometry = await page.evaluate(() => {
    const rect = (el) => {
      if (!(el instanceof HTMLElement)) {
        return null;
      }
      const box = el.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom, left: box.left, width: box.width };
    };
    const thumbs = [...document.querySelectorAll('.cb-stage__thumb')].map(rect);
    return {
      visual: rect(document.querySelector('.cb-product__visual')),
      stage: rect(document.querySelector('.cb-stage')),
      thumbs: rect(document.querySelector('.cb-stage__thumbs')),
      thumbItems: thumbs,
    };
  });
  check(
    `${label}: the blade stage spans the full width of the visual column`,
    stageGeometry.stage !== null &&
      stageGeometry.visual !== null &&
      stageGeometry.stage.width >= stageGeometry.visual.width - 2,
    stageGeometry.stage === null || stageGeometry.visual === null
      ? 'missing'
      : `stage=${String(Math.round(stageGeometry.stage.width))} visual=${String(Math.round(stageGeometry.visual.width))}`,
  );
  check(
    `${label}: the thumbnail row sits underneath the blade stage`,
    stageGeometry.stage !== null &&
      stageGeometry.thumbs !== null &&
      stageGeometry.thumbs.top >= stageGeometry.stage.bottom - 2,
    stageGeometry.stage === null || stageGeometry.thumbs === null
      ? 'missing'
      : `stageBottom=${String(Math.round(stageGeometry.stage.bottom))} thumbsTop=${String(Math.round(stageGeometry.thumbs.top))}`,
  );
  const thumbItems = stageGeometry.thumbItems;
  const thumbTops = thumbItems.map((item) => item?.top ?? Number.NaN);
  const horizontalRow =
    thumbItems.length === 3 &&
    thumbItems.every((item) => item !== null) &&
    Math.max(...thumbTops) - Math.min(...thumbTops) <= 4 &&
    thumbItems[0].left < thumbItems[1].left &&
    thumbItems[1].left < thumbItems[2].left;
  check(
    `${label}: the 3 stage icons sit in one left-to-right horizontal row`,
    horizontalRow,
    thumbItems.length === 3
      ? thumbItems
          .map((item) => (item === null ? 'missing' : `left=${String(Math.round(item.left))} top=${String(Math.round(item.top))}`))
          .join(' | ')
      : `${String(thumbItems.length)} items`,
  );
  await verifyCarPhoto(page, label);
  await verifyInstallationVideo(page, label);
  await verifyBladePhoto(page, label, 'Hilux');
  await verifyAdaptorPhoto(page, label, 'Hilux');
  await verifyProductInfographics(page, label, 'Hilux');
  await verifyProductReviews(page, label);
  await verifyStickyAddToCart(page, label, viewportName);
  await verifyHiluxAddToCart(page, label, viewportName);

  // 9. Rear-wiper car: Standard Beam offers Front Only and Front + Rear, and
  // Spray Wiper is Front Only.
  await openCarPage(
    page,
    watched,
    REAR_WIPER_CAR,
    `${label} CX-5 rear wiper`,
    `cx5-${viewportName}.png`,
  );
  await verifyBladePhoto(page, label, 'CX-5');
  await verifyAdaptorPhoto(page, label, 'CX-5');
  await verifyProductInfographics(page, label, 'CX-5');
  const cx5DefaultRear = await isRearRowVisible(page);
  check(
    `${label}: Front Only hides the Rear row on a rear-wiper car`,
    cx5DefaultRear.visible === false,
    `display=${cx5DefaultRear.display}`,
  );
  const kitKeys = await page.evaluate(() =>
    [...document.querySelectorAll('[data-cb-kit-select] option[data-cb-kit-key]')].map(
      (option) => option.getAttribute('data-cb-kit-key') ?? '',
    ),
  );
  check(
    `${label}: Standard Beam offers Front Only and Front + Rear, never Rear Only`,
    kitKeys.length === 2 &&
      kitKeys.includes('front') &&
      kitKeys.includes('front-rear') &&
      !kitKeys.includes('rear'),
    kitKeys.join(', '),
  );

  const frontRearSelected = await selectKitKey(page, 'front-rear');
  const cx5FrontRear = await isRearRowVisible(page);
  check(
    `${label}: Front + Rear shows the Rear row on a rear-wiper car`,
    frontRearSelected === 'front-rear' && cx5FrontRear.visible === true,
    `display=${cx5FrontRear.display}`,
  );
  const frontRearBlade = await imageLoadState(
    page,
    '[data-cb-diagram-photos] img.cb-bladediagram__photo',
  );
  check(
    `${label}: Front + Rear keeps the real front blade photos visible`,
    frontRearBlade.found && frontRearBlade.visible && frontRearBlade.complete && frontRearBlade.naturalWidth > 0,
    `found=${String(frontRearBlade.found)} visible=${String(frontRearBlade.visible)}`,
  );
  const rearBlade = await imageLoadState(
    page,
    '[data-cb-diagram-photo-row="rear"] img.cb-bladediagram__photo[src*="cb-blade-rear.png"]',
  );
  check(
    `${label}: Front + Rear shows the real Rear blade studio photo`,
    rearBlade.found && rearBlade.visible && rearBlade.complete === true && rearBlade.naturalWidth > 0,
    `found=${String(rearBlade.found)} visible=${String(rearBlade.visible)} complete=${String(rearBlade.complete)} naturalWidth=${String(rearBlade.naturalWidth)}`,
  );

  await page.locator('[data-cb-blade-style="spray"]').click();
  const sprayKitKeys = await page.evaluate(() =>
    [...document.querySelectorAll('[data-cb-kit-select] option[data-cb-kit-key]')].map(
      (option) => option.getAttribute('data-cb-kit-key') ?? '',
    ),
  );
  const spraySelectedKey = await page.evaluate(() => {
    const select = document.querySelector('[data-cb-kit-select]');
    return select instanceof HTMLSelectElement
      ? select.options[select.selectedIndex]?.getAttribute('data-cb-kit-key') ?? ''
      : '';
  });
  const sprayRear = await isRearRowVisible(page);
  const sprayStageSizes = await page.evaluate(() =>
    [...document.querySelectorAll('[data-cb-stage-sizes] .cb-stage__size')].map(
      (node) => node.textContent ?? '',
    ),
  );
  check(
    `${label}: Spray Wiper on a rear-wiper car offers only Front Only and resets the chooser`,
    sprayKitKeys.length === 1 && sprayKitKeys[0] === 'front' && spraySelectedKey === 'front',
    `keys=${sprayKitKeys.join(', ')} selected=${spraySelectedKey}`,
  );
  check(
    `${label}: switching to Spray Wiper hides the Rear row`,
    sprayRear.visible === false,
    `display=${sprayRear.display}`,
  );
  check(
    `${label}: switching to Spray Wiper hides the Rear size chip`,
    sprayStageSizes.length > 0 && sprayStageSizes.every((text) => !/Rear/i.test(text)),
    sprayStageSizes.join(' | '),
  );

  await page.locator('[data-cb-blade-style="standard"]').click();
  const restoredKitKeys = await page.evaluate(() =>
    [...document.querySelectorAll('[data-cb-kit-select] option[data-cb-kit-key]')].map(
      (option) => option.getAttribute('data-cb-kit-key') ?? '',
    ),
  );
  check(
    `${label}: switching back to Standard Beam restores Front Only and Front + Rear`,
    restoredKitKeys.length === 2 &&
      restoredKitKeys.includes('front') &&
      restoredKitKeys.includes('front-rear') &&
      !restoredKitKeys.includes('rear'),
    restoredKitKeys.join(', '),
  );

  // 10. The buy box stays clean: no warehouse pick slip preview for shoppers.
  await verifyPickSlipHidden(page, label);

  if (watched.errors.length > 0) {
    const split = splitErrors(watched);
    note(
      `INFO ${label}: ${String(split.noise.length)} Shopify shop.app iframe message(s) ignored, ${String(split.real.length)} real console error(s); failed responses: ${watched.failedUrls.length === 0 ? 'none' : watched.failedUrls.map(redactSecrets).join(', ')}`,
    );
  }

  await page.close();
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  console.log(`Verifying ${STORE_URL} in Chromium`);
  if (DRAFT_THEME) {
    console.log(`Draft theme ${PREVIEW_THEME_ID}, bound through ?preview_theme_id=`);
  } else {
    console.log('Published theme');
  }

  const browser = await chromium.launch();
  try {
    for (const viewport of VIEWPORTS) {
      const context = await browser.newContext({ ...viewport.settings, deviceScaleFactor: 1 });
      try {
        await unlock(context);
        await bindDraftTheme(context);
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

  const header = [
    `Store: ${STORE_URL}`,
    DRAFT_THEME
      ? `Theme: draft ${PREVIEW_THEME_ID} (requested through ?preview_theme_id=)`
      : 'Theme: published',
  ];
  writeFileSync(`${OUT_DIR}/report.txt`, `${[...header, '', ...reportLines].join('\n')}\n`);
  const total = passes + failures.length;
  console.log(`\n${String(passes)}/${String(total)} checks passed`);
  console.log(`Screenshots and the report are in ${OUT_DIR}/`);
  if (failures.length > 0) {
    console.log(`FAILED: ${failures.join('; ')}`);
    process.exitCode = 1;
  }
}

await main();
