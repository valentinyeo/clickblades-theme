#!/usr/bin/env node
/**
 * Click Blades preview links.
 *
 * The one supported way to build a storefront preview link for a pushed theme.
 * The dev store answers every public URL with /password, so each of these leaves
 * the operator stuck:
 *
 *   https://<store>.myshopify.com                     redirects to /password
 *   https://<store>.myshopify.com/?preview_theme_id=1 still hits /password
 *   https://<store>.myshopify.com/admin/themes/1/editor   the Theme Editor, not a preview
 *   https://<store>.myshopify.com/admin/online_store/preferences   no preview at all
 *
 * The only 1-click link that renders the pushed theme is
 *
 *   https://<store>.myshopify.com/admin/themes/<themeId>/preview
 *
 * Usage:
 *   node scripts/preview-link.mjs --theme 189884399866
 *   node scripts/preview-link.mjs --theme 189884399866 --json
 *   node scripts/preview-link.mjs --theme 189884399866 --store example.myshopify.com
 *   node scripts/preview-link.mjs --self-test
 */

import { fileURLToPath } from 'node:url';

/** The one store this repo ships to. */
export const DEFAULT_STORE = 'click-blades-v0qnjz9h.myshopify.com';

/** Markdown link text the operator sees in a chat or ticket. */
export const DEFAULT_LABEL = 'Preview Click Blades';

/** Theme id used by the self-test and the docs examples. */
export const SAMPLE_THEME_ID = '189884399866';

const STORE_PATTERN = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i;
const PREVIEW_PATTERN =
  /^https:\/\/([a-z0-9][a-z0-9-]*\.myshopify\.com)\/admin\/themes\/(\d+)\/preview$/i;
const EDITOR_PATTERN = /\/admin\/themes\/\d+\/editor\/?$/i;
const THEME_ID_PATTERN = /^\d+$/;

/** Every error ends with this, so the fix is in the message, not in a doc. */
const FIX_HINT =
  'Run `npm run preview-link` (or `npm run push`) and send the direct https://<store>/admin/themes/<id>/preview link.';

/**
 * URLs agents sent in the past. Each one leaves the operator on a password wall
 * or one click away from a preview. `runSelfTest` proves every one is rejected.
 */
export const PAST_MISTAKE_URLS = [
  `https://${DEFAULT_STORE}`,
  `https://${DEFAULT_STORE}/?preview_theme_id=${SAMPLE_THEME_ID}`,
  `https://${DEFAULT_STORE}/admin/themes/${SAMPLE_THEME_ID}/editor`,
  `https://${DEFAULT_STORE}/admin/online_store/preferences`,
];

export class PreviewLinkError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PreviewLinkError';
  }
}

function withHint(reason) {
  return new PreviewLinkError(`${reason}. ${FIX_HINT}`);
}

function quote(value) {
  const text = String(value ?? '').trim();
  return text === '' ? '(empty)' : `"${text}"`;
}

/**
 * Turn anything store-ish into a lowercase myshopify host.
 * Accepts `https://Foo.myshopify.com/admin`, `foo.myshopify.com/`, `foo`, and rejects the rest.
 */
export function normalizeStore(rawStore = DEFAULT_STORE) {
  const raw = String(rawStore ?? '').trim();
  if (raw === '') {
    throw withHint('Store handle is empty and there is no default to fall back on');
  }

  const withoutProtocol = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  const host = withoutProtocol.split(/[/?#]/)[0].toLowerCase();

  if (!STORE_PATTERN.test(host)) {
    // A bare handle such as "click-blades" is a common mistake; name the fix.
    const suggestion = /^[a-z0-9][a-z0-9-]*$/i.test(host) ? ` Try "${host}.myshopify.com".` : '';
    throw withHint(
      `Store handle ${quote(raw)} is not a Shopify store host${suggestion} Expected something like ${DEFAULT_STORE}`,
    );
  }

  return host;
}

/** A theme id is a numeric Shopify id, never a name and never "live". */
export function normalizeThemeId(rawThemeId) {
  const raw = String(rawThemeId ?? '').trim();
  if (!THEME_ID_PATTERN.test(raw)) {
    throw withHint(
      `Theme id ${quote(raw)} is not a numeric Shopify theme id (for example ${SAMPLE_THEME_ID})`,
    );
  }
  return raw;
}

/**
 * Return `candidateUrl` when it is a direct 1-click storefront preview, throw otherwise.
 * Every rejection names the mistake and the command that produces the right link.
 */
export function assertDirectPreviewUrl(candidateUrl) {
  const raw = String(candidateUrl ?? '').trim();

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw withHint(`Not a valid URL: ${quote(raw)}`);
  }

  if (parsed.protocol !== 'https:') {
    throw withHint(`Preview links use https, got ${quote(parsed.protocol)} in ${quote(raw)}`);
  }

  if (parsed.pathname.includes('/online_store/preferences')) {
    throw withHint(
      `Online Store Preferences is not a preview and never shows the pushed theme (${quote(raw)})`,
    );
  }

  if (parsed.searchParams.has('preview_theme_id')) {
    throw withHint(
      `?preview_theme_id= still hits the dev-store password wall (${quote(raw)})`,
    );
  }

  if (EDITOR_PATTERN.test(parsed.pathname)) {
    throw withHint(`The Theme Editor is not a 1-click storefront preview (${quote(raw)})`);
  }

  if (parsed.pathname === '/' || parsed.pathname === '') {
    throw withHint(`A bare store root redirects to /password on the dev store (${quote(raw)})`);
  }

  const match = PREVIEW_PATTERN.exec(parsed.href);
  if (match === null) {
    throw withHint(
      `Not a direct preview URL (${quote(raw)}). The only accepted shape is https://<store>/admin/themes/<id>/preview`,
    );
  }

  return parsed.href;
}

/**
 * Build every link a pushed theme needs. `previewUrl` is validated before it is returned.
 */
export function buildPreviewLinks({
  store = DEFAULT_STORE,
  themeId,
  label = DEFAULT_LABEL,
} = {}) {
  const host = normalizeStore(store);
  const id = normalizeThemeId(themeId);
  const text = String(label ?? '').trim() === '' ? DEFAULT_LABEL : String(label).trim();

  const previewUrl = `https://${host}/admin/themes/${id}/preview`;
  const editorUrl = `https://${host}/admin/themes/${id}/editor`;

  assertDirectPreviewUrl(previewUrl);

  return {
    store: host,
    themeId: id,
    label: text,
    previewUrl,
    editorUrl,
    markdown: `[${text}](${previewUrl})`,
  };
}

/** True when `value` is a direct preview URL. Never throws. */
export function isDirectPreviewUrl(value) {
  try {
    assertDirectPreviewUrl(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Prove the guard against the four URLs agents actually sent, and prove it passes
 * the real preview link. Returns a list of failure strings, empty when all pass.
 */
export function runSelfTest() {
  const failures = [];

  for (const url of PAST_MISTAKE_URLS) {
    let message = '';
    try {
      assertDirectPreviewUrl(url);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }

    if (message === '') {
      failures.push(`assertDirectPreviewUrl accepted a past mistake URL: ${url}`);
      continue;
    }
    if (!message.includes('npm run preview-link')) {
      failures.push(`error for ${url} does not name "npm run preview-link": ${message}`);
    }
    if (!message.includes('/admin/themes/<id>/preview')) {
      failures.push(`error for ${url} does not name "/admin/themes/<id>/preview": ${message}`);
    }
  }

  const goodUrl = `https://${DEFAULT_STORE}/admin/themes/${SAMPLE_THEME_ID}/preview`;
  try {
    assertDirectPreviewUrl(goodUrl);
  } catch (error) {
    failures.push(
      `assertDirectPreviewUrl rejected the real preview link ${goodUrl}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const links = buildPreviewLinks({ themeId: SAMPLE_THEME_ID });
  if (links.previewUrl !== goodUrl) {
    failures.push(`buildPreviewLinks built ${links.previewUrl}, expected ${goodUrl}`);
  }
  if (links.markdown !== `[${DEFAULT_LABEL}](${goodUrl})`) {
    failures.push(`buildPreviewLinks built unexpected markdown: ${links.markdown}`);
  }

  return failures;
}

const USAGE = `Usage:
  node scripts/preview-link.mjs --theme <id> [--store <host>] [--label <text>] [--json]
  node scripts/preview-link.mjs --self-test

Builds the direct 1-click storefront preview link for a pushed theme:
  https://<store>/admin/themes/<id>/preview`;

function parseArgs(argv) {
  const options = {
    themeId: undefined,
    store: DEFAULT_STORE,
    label: DEFAULT_LABEL,
    json: false,
    selfTest: false,
    help: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--self-test') {
      options.selfTest = true;
    } else if (arg === '--json') {
      options.json = true;
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--theme' || arg === '--theme-id') {
      index += 1;
      options.themeId = argv[index];
    } else if (arg === '--store') {
      index += 1;
      options.store = argv[index];
    } else if (arg === '--label') {
      index += 1;
      options.label = argv[index];
    } else {
      throw new PreviewLinkError(`Unknown argument ${quote(arg)}. ${FIX_HINT}`);
    }
  }

  return options;
}

function printLinks(links) {
  console.log(`store     ${links.store}`);
  console.log(`theme     ${links.themeId}`);
  console.log(`preview   ${links.previewUrl}`);
  console.log(`markdown  ${links.markdown}`);
  console.log(`editor    ${links.editorUrl}`);
}

function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }

  if (options.help) {
    console.log(USAGE);
    return 0;
  }

  if (options.selfTest) {
    const failures = runSelfTest();
    if (failures.length > 0) {
      for (const failure of failures) {
        console.error(`FAIL ${failure}`);
      }
      console.error(`preview-link self-test: ${String(failures.length)} failure(s)`);
      return 1;
    }
    console.log(
      `preview-link self-test: ${String(PAST_MISTAKE_URLS.length)} past mistake URLs rejected, real preview link accepted`,
    );
    return 0;
  }

  if (options.themeId === undefined) {
    console.error(`--theme <id> is required. ${FIX_HINT}`);
    console.error(USAGE);
    return 2;
  }

  let links;
  try {
    links = buildPreviewLinks({
      store: options.store,
      themeId: options.themeId,
      label: options.label,
    });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }

  if (options.json) {
    console.log(JSON.stringify(links, null, 2));
  } else {
    printLinks(links);
  }
  return 0;
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = main(process.argv.slice(2));
}
