#!/usr/bin/env node
/**
 * Package the theme for upload.
 *
 * The zip contains the seven Shopify theme directories and nothing else, so a
 * reviewer can see exactly what ships. Dev files (data, docs, scripts, src,
 * tests, node_modules) are never packed.
 */

import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(HERE, '..');

/** Directories a Shopify theme may contain. */
export const THEME_DIRS = [
  'assets',
  'config',
  'layout',
  'locales',
  'sections',
  'snippets',
  'templates',
];

/** Files that must exist or the theme will not upload. */
export const REQUIRED_FILES = [
  'config/settings_schema.json',
  'layout/theme.liquid',
  'locales/en.default.json',
  'templates/index.json',
  'assets/clickblades-tokens.css',
  'assets/cb-storefront.css',
  'assets/cb-app.js',
];

/** Entries that must never appear inside the zip. */
export const FORBIDDEN_ENTRIES = [
  'data/',
  'docs/',
  'scripts/',
  'src/',
  'tests/',
  'node_modules/',
  'package.json',
  'package-lock.json',
  'CLAUDE.md',
];

function fail(message) {
  console.error(`package-theme: ${message}`);
  process.exit(1);
}

function main() {
  const missing = REQUIRED_FILES.filter((file) => !existsSync(join(ROOT, file)));
  if (missing.length > 0) {
    fail(`missing required file(s): ${missing.join(', ')}. Run npm run build:js and npm run build:data first.`);
  }
  for (const dir of THEME_DIRS) {
    if (!existsSync(join(ROOT, dir)) || !statSync(join(ROOT, dir)).isDirectory()) {
      fail(`missing theme directory ${dir}/`);
    }
  }

  const output = join(ROOT, 'dist', 'clickblades-theme.zip');
  rmSync(output, { force: true });
  mkdirSync(dirname(output), { recursive: true });

  const zip = spawnSync(
    'zip',
    ['-r', '-q', '-X', output, ...THEME_DIRS, '-x', '*.DS_Store', '*.map'],
    { cwd: ROOT, encoding: 'utf8' },
  );
  if (zip.error !== undefined || zip.status !== 0) {
    fail(`zip failed: ${zip.error?.message ?? zip.stderr}`);
  }

  const listing = spawnSync('unzip', ['-Z1', output], { encoding: 'utf8' });
  if (listing.status !== 0) {
    fail(`could not list the archive: ${listing.stderr}`);
  }
  const entries = listing.stdout.trim().split('\n').filter((entry) => entry !== '');

  for (const entry of entries) {
    const forbidden = FORBIDDEN_ENTRIES.find((prefix) => entry.startsWith(prefix));
    if (forbidden !== undefined) {
      fail(`archive contains a development file: ${entry}`);
    }
    if (!THEME_DIRS.some((dir) => entry.startsWith(`${dir}/`))) {
      fail(`archive contains an entry outside the theme directories: ${entry}`);
    }
  }

  for (const file of REQUIRED_FILES) {
    if (!entries.includes(file)) {
      fail(`archive is missing ${file}`);
    }
  }

  const sizeKb = (statSync(output).size / 1024).toFixed(1);
  console.log(`wrote dist/clickblades-theme.zip: ${String(entries.length)} entries, ${sizeKb} KB`);
}

if (process.argv[1] !== undefined && process.argv[1].endsWith('package-theme.mjs')) {
  main();
}
