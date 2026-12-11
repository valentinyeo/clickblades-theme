#!/usr/bin/env node
/**
 * The only supported way to push this theme to the dev store.
 *
 * A push that does not end with a direct 1-click preview link counts as not done,
 * so this script prints the validated link and the Markdown form every time.
 *
 * Usage:
 *   node scripts/push-theme.mjs --theme 189884399866
 *   node scripts/push-theme.mjs --theme 189884399866 --allow-live
 *   node scripts/push-theme.mjs --theme 189884399866 --only sections/cb-hero.liquid
 *   node scripts/push-theme.mjs --theme 189884399866 --include-settings
 *
 * Flags:
 *   --theme <id>     required, the numeric Shopify theme id to push
 *   --store <host>   defaults to click-blades-v0qnjz9h.myshopify.com
 *   --allow-live     allow the push to land on the live theme
 *   --only <path>    push a single path, repeatable
 *   --label <text>   Markdown link text, defaults to "Preview Click Blades"
 *   --include-settings  also push config/settings_data.json, which holds the
 *                       merchant's Theme Customizer settings. Off by default:
 *                       pushing theme code must never overwrite a live
 *                       car_images_api_key or any other merchant setting.
 */

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildPreviewLinks,
  DEFAULT_LABEL,
  DEFAULT_STORE,
  normalizeStore,
  normalizeThemeId,
  PreviewLinkError,
} from './preview-link.mjs';

const EXIT_USAGE = 2;
const EXIT_PUSH_FAILED = 1;

/**
 * The merchant's Theme Customizer settings live here. A push that carries this
 * file replaces whatever the merchant saved in the Shopify editor, including
 * `car_images_api_key`, so it is ignored unless someone asks for it.
 */
export const SETTINGS_DATA_PATH = 'config/settings_data.json';

const USAGE = `Usage:
  node scripts/push-theme.mjs --theme <id> [--store <host>] [--allow-live] [--only <path>]... [--label <text>] [--include-settings]

Pushes the theme with the Shopify CLI and prints the direct 1-click preview link:
  https://<store>/admin/themes/<id>/preview

config/settings_data.json is ignored by default, so a code push never overwrites
the merchant's Theme Customizer settings. Pass --include-settings to push it.`;

/** Prefer the user-installed Shopify CLI, fall back to whatever is on PATH. */
export function resolveShopifyBinary({ home = homedir(), exists = existsSync } = {}) {
  const local = join(home, '.npm-global', 'bin', 'shopify');
  return exists(local) ? local : 'shopify';
}

/** Build the exact CLI arguments, so the preview contract is one place. */
export function buildPushArgs({
  store = DEFAULT_STORE,
  themeId,
  allowLive = false,
  only = [],
  includeSettings = false,
} = {}) {
  const host = normalizeStore(store);
  const id = normalizeThemeId(themeId);
  const args = ['theme', 'push', '--store', host, '--theme', id, '--json', '--no-color'];
  if (!includeSettings) {
    args.push('--ignore', SETTINGS_DATA_PATH);
  }
  if (allowLive) {
    args.push('--allow-live');
  }
  for (const path of only) {
    args.push('--only', String(path));
  }
  return args;
}

/** Read the `--json` output of `shopify theme push` and insist it succeeded. */
export function readPushResult(stdout) {
  const text = String(stdout ?? '').trim();
  if (text === '') {
    throw new Error(
      'shopify theme push printed nothing. Re-run with --json and check the push manually.',
    );
  }

  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error(`shopify theme push did not print JSON:\n${text.slice(0, 400)}`);
  }

  // The CLI prints one object today; accept a one-item array so a future shape change
  // still reports the pushed theme instead of silently dropping the preview link.
  const result = Array.isArray(payload) ? payload[0] : payload;

  if (result === undefined || result === null) {
    throw new Error('shopify theme push printed an empty JSON result.');
  }
  if (result.status !== 'success') {
    throw new Error(
      `shopify theme push did not report success (status: ${String(result.status ?? 'missing')}).`,
    );
  }

  const themeId = result.theme?.id;
  if (themeId === undefined || themeId === null || String(themeId).trim() === '') {
    throw new Error('shopify theme push reported success but returned no theme.id.');
  }

  return { status: 'success', themeId: String(themeId).trim() };
}

function parseArgs(argv) {
  const options = {
    themeId: undefined,
    store: DEFAULT_STORE,
    allowLive: false,
    only: [],
    label: DEFAULT_LABEL,
    includeSettings: false,
    help: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--theme' || arg === '--theme-id') {
      index += 1;
      options.themeId = argv[index];
    } else if (arg === '--store') {
      index += 1;
      options.store = argv[index];
    } else if (arg === '--allow-live') {
      options.allowLive = true;
    } else if (arg === '--include-settings') {
      options.includeSettings = true;
    } else if (arg === '--only') {
      index += 1;
      options.only.push(argv[index]);
    } else if (arg === '--label') {
      index += 1;
      options.label = argv[index];
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else {
      throw new PreviewLinkError(`Unknown argument "${String(arg)}".`);
    }
  }

  return options;
}

function printLinks(links) {
  console.log('');
  console.log('1-click preview link');
  console.log(links.previewUrl);
  console.log('');
  console.log('Markdown, ready to paste');
  console.log(links.markdown);
  console.log('');
  console.log('Theme editor');
  console.log(links.editorUrl);
}

function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(USAGE);
    return EXIT_USAGE;
  }

  if (options.help) {
    console.log(USAGE);
    return 0;
  }

  if (!/^\d+$/.test(String(options.themeId ?? '').trim())) {
    console.error(
      `--theme <id> is required and must be a numeric Shopify theme id, got "${String(options.themeId ?? '')}".`,
    );
    console.error(USAGE);
    return EXIT_USAGE;
  }

  let args;
  try {
    args = buildPushArgs(options);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(USAGE);
    return EXIT_USAGE;
  }

  const binary = resolveShopifyBinary();
  console.log(`push: ${binary} ${args.join(' ')}`);

  const result = spawnSync(binary, args, {
    stdio: ['inherit', 'pipe', 'pipe'],
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });

  if (result.error !== undefined && result.error !== null) {
    console.error(`push: could not run "${binary}": ${result.error.message}`);
    console.error('Install the Shopify CLI with: npm install --global @shopify/cli');
    return EXIT_PUSH_FAILED;
  }

  if (result.status !== 0) {
    const stderr = String(result.stderr ?? '').trim();
    const stdout = String(result.stdout ?? '').trim();
    console.error(`push: shopify exited with status ${String(result.status)}.`);
    if (stderr !== '') {
      console.error(stderr);
    }
    if (stdout !== '') {
      console.error(stdout);
    }
    return result.status === null ? EXIT_PUSH_FAILED : result.status;
  }

  let pushed;
  try {
    pushed = readPushResult(result.stdout);
  } catch (error) {
    console.error(`push: ${error instanceof Error ? error.message : String(error)}`);
    return EXIT_PUSH_FAILED;
  }

  const links = buildPreviewLinks({
    store: options.store,
    themeId: pushed.themeId,
    label: options.label,
  });

  if (options.themeId !== undefined && String(options.themeId).trim() !== pushed.themeId) {
    console.log(
      `push: Shopify pushed theme ${pushed.themeId}, not the requested ${String(options.themeId).trim()}.`,
    );
  }

  printLinks(links);
  return 0;
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = main(process.argv.slice(2));
}
