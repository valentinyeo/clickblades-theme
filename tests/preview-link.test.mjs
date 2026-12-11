/**
 * Preview link tests.
 *
 * Two layers: the link builder must always produce the direct 1-click preview URL,
 * and the guard must reject every link an agent sent in the past that leaves the
 * operator on a password wall. Assert the messages too, because the message is what
 * the next agent reads when its link is refused.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  assertDirectPreviewUrl,
  buildPreviewLinks,
  DEFAULT_LABEL,
  DEFAULT_STORE,
  isDirectPreviewUrl,
  normalizeStore,
  normalizeThemeId,
  PAST_MISTAKE_URLS,
  PreviewLinkError,
  runSelfTest,
  SAMPLE_THEME_ID,
} from '../scripts/preview-link.mjs';
import {
  buildPushArgs,
  readPushResult,
  resolveShopifyBinary,
  SETTINGS_DATA_PATH,
} from '../scripts/push-theme.mjs';

const REAL_PREVIEW_URL = `https://${DEFAULT_STORE}/admin/themes/${SAMPLE_THEME_ID}/preview`;

// ---------------------------------------------------------------------------
// One store, one theme, one link shape.
// ---------------------------------------------------------------------------

test('buildPreviewLinks returns the direct 1-click preview URL and its Markdown form', () => {
  const links = buildPreviewLinks({ themeId: SAMPLE_THEME_ID });

  assert.equal(links.store, DEFAULT_STORE);
  assert.equal(links.themeId, SAMPLE_THEME_ID);
  assert.equal(links.previewUrl, REAL_PREVIEW_URL);
  assert.equal(links.markdown, `[${DEFAULT_LABEL}](${REAL_PREVIEW_URL})`);
  assert.equal(
    links.editorUrl,
    `https://${DEFAULT_STORE}/admin/themes/${SAMPLE_THEME_ID}/editor`,
  );
});

test('buildPreviewLinks honours a custom store and label', () => {
  const links = buildPreviewLinks({
    store: 'https://Example-Store.myshopify.com/admin',
    themeId: '42',
    label: 'Preview shop',
  });

  assert.equal(links.store, 'example-store.myshopify.com');
  assert.equal(links.previewUrl, 'https://example-store.myshopify.com/admin/themes/42/preview');
  assert.equal(links.markdown, '[Preview shop](https://example-store.myshopify.com/admin/themes/42/preview)');
});

test('buildPreviewLinks refuses a store that is not a myshopify host', () => {
  assert.throws(
    () => buildPreviewLinks({ store: 'click-blades', themeId: SAMPLE_THEME_ID }),
    (error) => {
      assert.ok(error instanceof PreviewLinkError);
      assert.match(error.message, /click-blades/);
      assert.match(error.message, /click-blades\.myshopify\.com/);
      assert.match(error.message, /npm run preview-link/);
      return true;
    },
  );
});

test('buildPreviewLinks refuses a theme id that is not numeric', () => {
  for (const themeId of ['live', 'main', '', undefined, '12ab']) {
    assert.throws(
      () => buildPreviewLinks({ themeId }),
      (error) => {
        assert.ok(error instanceof PreviewLinkError);
        assert.match(error.message, /npm run preview-link/);
        assert.match(error.message, /admin\/themes\/<id>\/preview/);
        return true;
      },
      `theme id ${String(themeId)} should be refused`,
    );
  }
});

test('normalizeStore strips protocol and path and lowercases', () => {
  assert.equal(normalizeStore('HTTPS://Click-Blades-V0QNJZ9H.myshopify.com/'), DEFAULT_STORE);
  assert.equal(normalizeStore(`${DEFAULT_STORE}/admin/themes/1/preview`), DEFAULT_STORE);
  assert.equal(normalizeStore(), DEFAULT_STORE);
});

test('normalizeStore refuses empty and foreign hosts', () => {
  assert.throws(() => normalizeStore(''), PreviewLinkError);
  assert.throws(() => normalizeStore('clickblades.myshopify.io'), PreviewLinkError);
  assert.throws(() => normalizeStore('https://example.com'), PreviewLinkError);
});

test('normalizeThemeId keeps numeric ids and refuses everything else', () => {
  assert.equal(normalizeThemeId(189884399866), '189884399866');
  assert.throws(() => normalizeThemeId('theme-one'), PreviewLinkError);
});

// ---------------------------------------------------------------------------
// The four links agents actually sent. Each must be refused, with the fix named.
// ---------------------------------------------------------------------------

test('the past mistake list holds the bare root, preview_theme_id, editor and preferences URLs', () => {
  assert.equal(PAST_MISTAKE_URLS.length, 4);

  const [bareRoot, previewThemeId, editor, preferences] = PAST_MISTAKE_URLS;
  assert.equal(bareRoot, `https://${DEFAULT_STORE}`);
  assert.match(previewThemeId, /preview_theme_id=/);
  assert.match(editor, /\/admin\/themes\/\d+\/editor$/);
  assert.match(preferences, /\/admin\/online_store\/preferences$/);
});

test('every past mistake URL is refused with an error that names the fix', () => {
  for (const url of PAST_MISTAKE_URLS) {
    assert.throws(
      () => assertDirectPreviewUrl(url),
      (error) => {
        assert.ok(error instanceof PreviewLinkError, `${url} should throw PreviewLinkError`);
        assert.match(error.message, /npm run preview-link/, `${url} error must name the command`);
        assert.match(
          error.message,
          /\/admin\/themes\/<id>\/preview/,
          `${url} error must name the link shape`,
        );
        return true;
      },
      `${url} must be refused`,
    );
  }
});

test('the bare dev-store root is refused because it redirects to /password', () => {
  assert.throws(
    () => assertDirectPreviewUrl(`https://${DEFAULT_STORE}/`),
    /\/password/,
  );
});

test('a ?preview_theme_id= link is refused because it hits the password wall', () => {
  assert.throws(
    () => assertDirectPreviewUrl(`https://${DEFAULT_STORE}/?preview_theme_id=${SAMPLE_THEME_ID}`),
    /password wall/,
  );
});

test('the Theme Editor link is refused because it is not a storefront preview', () => {
  assert.throws(
    () => assertDirectPreviewUrl(`https://${DEFAULT_STORE}/admin/themes/${SAMPLE_THEME_ID}/editor`),
    /Theme Editor/,
  );
});

test('Online Store Preferences is refused outright', () => {
  assert.throws(
    () => assertDirectPreviewUrl(`https://${DEFAULT_STORE}/admin/online_store/preferences`),
    /Preferences/,
  );
});

test('malformed and insecure URLs are refused', () => {
  assert.throws(() => assertDirectPreviewUrl('not a url'), /Not a valid URL/);
  assert.throws(() => assertDirectPreviewUrl(''), /Not a valid URL/);
  assert.throws(
    () => assertDirectPreviewUrl(`http://${DEFAULT_STORE}/admin/themes/1/preview`),
    /https/,
  );
  assert.throws(
    () => assertDirectPreviewUrl(`https://${DEFAULT_STORE}/admin/themes/abc/preview`),
    /admin\/themes\/<id>\/preview/,
  );
});

// ---------------------------------------------------------------------------
// The guard passes the real link, and the self-test proves both directions.
// ---------------------------------------------------------------------------

test('the real preview link passes and comes back unchanged', () => {
  assert.equal(assertDirectPreviewUrl(REAL_PREVIEW_URL), REAL_PREVIEW_URL);
  assert.equal(isDirectPreviewUrl(REAL_PREVIEW_URL), true);
  assert.equal(isDirectPreviewUrl(`https://${DEFAULT_STORE}/`), false);
});

test('runSelfTest reports no failures', () => {
  assert.deepEqual(runSelfTest(), []);
});

// ---------------------------------------------------------------------------
// The push path cannot skip the preview link: its arguments and result are checked.
// ---------------------------------------------------------------------------

test('buildPushArgs pushes the requested theme with --json and no colour', () => {
  assert.deepEqual(buildPushArgs({ themeId: SAMPLE_THEME_ID }), [
    'theme',
    'push',
    '--store',
    DEFAULT_STORE,
    '--theme',
    SAMPLE_THEME_ID,
    '--json',
    '--no-color',
    '--ignore',
    SETTINGS_DATA_PATH,
  ]);
});

test('a theme push ignores the merchant Theme Customizer settings by default', () => {
  // A live car_images_api_key and every other saved setting live in this file.
  // A code push that carries it wipes whatever the merchant saved in the editor.
  const args = buildPushArgs({ themeId: SAMPLE_THEME_ID });
  const at = args.indexOf('--ignore');
  assert.ok(at >= 0, 'a default push must ignore config/settings_data.json');
  assert.equal(args[at + 1], 'config/settings_data.json');
  assert.equal(SETTINGS_DATA_PATH, 'config/settings_data.json');
});

test('--include-settings is the only way a push carries the settings file', () => {
  const args = buildPushArgs({ themeId: SAMPLE_THEME_ID, includeSettings: true });
  assert.equal(args.includes('--ignore'), false);
  assert.equal(args.includes('config/settings_data.json'), false);
  assert.deepEqual(args, [
    'theme',
    'push',
    '--store',
    DEFAULT_STORE,
    '--theme',
    SAMPLE_THEME_ID,
    '--json',
    '--no-color',
  ]);
});

test('buildPushArgs carries --allow-live and every --only path', () => {
  const args = buildPushArgs({
    themeId: SAMPLE_THEME_ID,
    allowLive: true,
    only: ['sections/cb-hero.liquid', 'templates/index.json'],
  });

  assert.deepEqual(args.slice(10), [
    '--allow-live',
    '--only',
    'sections/cb-hero.liquid',
    '--only',
    'templates/index.json',
  ]);
});

test('buildPushArgs refuses a missing or non-numeric theme id', () => {
  assert.throws(() => buildPushArgs({}), PreviewLinkError);
  assert.throws(() => buildPushArgs({ themeId: 'live' }), PreviewLinkError);
});

test('readPushResult accepts a successful push and returns the theme id', () => {
  const stdout = JSON.stringify({
    status: 'success',
    theme: { id: 189884399866, name: 'Click Blades', role: 'unpublished' },
  });

  assert.deepEqual(readPushResult(stdout), { status: 'success', themeId: SAMPLE_THEME_ID });
});

test('readPushResult refuses a failed push, empty output and a missing theme id', () => {
  assert.throws(() => readPushResult(''), /printed nothing/);
  assert.throws(() => readPushResult('not json'), /did not print JSON/);
  assert.throws(() => readPushResult(JSON.stringify({ status: 'error' })), /did not report success/);
  assert.throws(
    () => readPushResult(JSON.stringify({ status: 'success' })),
    /no theme\.id/,
  );
});

test('resolveShopifyBinary prefers the local CLI and falls back to PATH', () => {
  assert.equal(
    resolveShopifyBinary({ home: '/home/tester', exists: (path) => path.endsWith('/bin/shopify') }),
    '/home/tester/.npm-global/bin/shopify',
  );
  assert.equal(resolveShopifyBinary({ home: '/home/tester', exists: () => false }), 'shopify');
});
