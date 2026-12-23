#!/usr/bin/env node
/**
 * Click Blades theme linter.
 *
 * Six rules, no dependencies, Node 22 ESM. Run it with no arguments to lint
 * this repository, or with --self-test to prove every rule catches a real
 * broken fixture.
 *
 * Rule 1  no hardcoded hex colour outside assets/clickblades-tokens.css
 * Rule 2  no partner or competitor brand name anywhere in storefront files
 * Rule 3  no `.products | concat:` in Liquid
 * Rule 4  every JSON file and every Liquid schema block parses
 * Rule 5  no inline <script> logic in Liquid (external src or JSON data only)
 * Rule 6  no hand-written /assets/ runtime URL (Liquid `asset_url` builds it)
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(HERE, '..');
const TOKEN_FILE = 'assets/clickblades-tokens.css';

/** Rule identifiers, in report order. */
export const RULES = [
  'token-colour',
  'foreign-brand',
  'products-concat',
  'json-schema',
  'inline-script',
  'asset-url',
];

/** Words that may never reach a storefront file. Matched case-insensitively. */
export const FOREIGN_BRANDS = [
  'ezyfit',
  'click shades',
  'clickshades',
  'sunshade',
  'uniwiper',
  'mywipersize',
];

/** Directories whose files are served to a browser. */
const STOREFRONT_DIRS = ['sections', 'snippets', 'layout', 'templates', 'assets', 'src'];

/** Storefront files plus the source and generated CSV data that feeds them. */
const BRAND_SCAN_DIRS = [...STOREFRONT_DIRS, 'data', 'docs'];

/** Brand names and competitor media markers banned from every scanned file. */
const FOREIGN_MARKERS = [...FOREIGN_BRANDS, 'wp-content'];

const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', '.audit']);

function walk(dir, onFile) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) {
        continue;
      }
      walk(join(dir, entry.name), onFile);
      continue;
    }
    if (entry.isFile()) {
      onFile(join(dir, entry.name));
    }
  }
}

function filesIn(root, dirs, extensions) {
  const found = [];
  for (const dir of dirs) {
    const absolute = join(root, dir);
    if (!existsSync(absolute) || !statSync(absolute).isDirectory()) {
      continue;
    }
    walk(absolute, (file) => {
      if (extensions.some((extension) => file.endsWith(extension))) {
        found.push(file);
      }
    });
  }
  return found.sort();
}

function toPosix(path) {
  return path.split(sep).join('/');
}

function relativeTo(root, file) {
  return toPosix(relative(root, file));
}

function violation(rule, file, line, message) {
  return { rule, file, line, message };
}

function linesOf(file) {
  return readFileSync(file, 'utf8').split('\n');
}

// Rule 1: hex colours only in the token sheet.

const HEX_COLOUR = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-zA-Z_-])/g;
const TOKEN_OK = 'cb-token-ok';

function checkHexColours(root) {
  const problems = [];
  const cssFiles = filesIn(root, ['assets'], ['.css']).filter(
    (file) => relativeTo(root, file) !== TOKEN_FILE,
  );
  const liquidFiles = filesIn(root, ['sections', 'snippets', 'layout'], ['.liquid']);

  for (const file of [...cssFiles, ...liquidFiles]) {
    const lines = linesOf(file);
    lines.forEach((line, index) => {
      if (line.includes(TOKEN_OK)) {
        return;
      }
      for (const match of line.matchAll(HEX_COLOUR)) {
        const offset = match.index ?? 0;
        const before = offset === 0 ? '' : line[offset - 1];
        if (/[0-9a-zA-Z_&-]/.test(before)) {
          continue;
        }
        problems.push(
          violation(
            'token-colour',
            relativeTo(root, file),
            index + 1,
            `${match[0]} is a literal colour; use var(--cb-...) from ${TOKEN_FILE}`,
          ),
        );
      }
    });
  }
  return problems;
}

// Rule 2: no partner or competitor brand leaks.

function checkForeignBrands(root) {
  const problems = [];
  for (const file of filesIn(root, BRAND_SCAN_DIRS, [''])) {
    const lines = linesOf(file);
    lines.forEach((line, index) => {
      const lowered = line.toLowerCase();
      for (const marker of FOREIGN_MARKERS) {
        const at = lowered.indexOf(marker);
        if (at === -1) {
          continue;
        }
        problems.push(
          violation(
            'foreign-brand',
            relativeTo(root, file),
            index + 1,
            marker === 'wp-content'
              ? '"wp-content" is competitor media markup; scrub the URL'
              : `"${line.slice(at, at + marker.length)}" is a foreign brand name`,
          ),
        );
        break;
      }
    });
  }
  return problems;
}

// Rule 3: no .products piped into concat.

function checkProductsConcat(root) {
  const problems = [];
  const pattern = /\.products\s*\|\s*concat/;
  for (const file of filesIn(root, ['sections', 'snippets', 'layout', 'templates'], ['.liquid'])) {
    linesOf(file).forEach((line, index) => {
      if (pattern.test(line)) {
        problems.push(
          violation(
            'products-concat',
            relativeTo(root, file),
            index + 1,
            '.products is a ProductsDrop; piping it into concat silently returns nothing',
          ),
        );
      }
    });
  }
  return problems;
}

// Rule 4: every JSON document and every Liquid schema parses.

const SCHEMA_BLOCK = /{%-?\s*schema\s*-?%}([\s\S]*?){%-?\s*endschema\s*-?%}/g;

function checkJson(root) {
  const problems = [];
  const jsonFiles = [
    ...filesIn(root, ['templates', 'config', 'locales'], ['.json']),
    ...filesIn(root, ['sections'], ['.json']).filter((file) => file.endsWith('-group.json')),
  ];

  for (const file of jsonFiles) {
    const text = readFileSync(file, 'utf8');
    try {
      JSON.parse(text);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      problems.push(violation('json-schema', relativeTo(root, file), 1, `invalid JSON: ${message}`));
    }
  }

  for (const file of filesIn(root, ['sections', 'snippets'], ['.liquid'])) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(SCHEMA_BLOCK)) {
      const body = match[1] ?? '';
      const before = text.slice(0, match.index ?? 0);
      const line = before.split('\n').length;
      try {
        JSON.parse(body);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        problems.push(
          violation('json-schema', relativeTo(root, file), line, `invalid schema: ${message}`),
        );
      }
    }
  }
  return problems;
}

// Rule 5: no JavaScript logic inside Liquid.

const SCRIPT_TAG = /<script\b([^>]*)>/gi;
const ALLOWED_SCRIPT_TYPE = /type\s*=\s*["']application\/(?:json|ld\+json)["']/i;
const EXTERNAL_SCRIPT = /\bsrc\s*=\s*["'][^"']+["']/i;

function checkInlineScripts(root) {
  const problems = [];
  for (const file of filesIn(root, ['sections', 'snippets', 'layout', 'templates'], ['.liquid'])) {
    const lines = linesOf(file);
    lines.forEach((line, index) => {
      for (const match of line.matchAll(SCRIPT_TAG)) {
        const attributes = match[1] ?? '';
        if (ALLOWED_SCRIPT_TYPE.test(attributes) || EXTERNAL_SCRIPT.test(attributes)) {
          continue;
        }
        problems.push(
          violation(
            'inline-script',
            relativeTo(root, file),
            index + 1,
            'inline <script> in Liquid; put the behaviour in src/ and load it with <script src>',
          ),
        );
      }
    });
  }
  return problems;
}

// Rule 6: a runtime asset URL is built by Liquid, never typed by hand.

/**
 * A hand-written `/assets/...` path works on a preview theme and 404s on a live
 * store, because Shopify serves theme assets from a versioned CDN directory.
 * Only `{{ 'file.css' | asset_url }}` knows that URL, so the literal may never
 * appear as a runtime destination in the script or the markup.
 */
const HARDCODED_ASSET_URL = /(['"`])\/assets\//;

function checkAssetUrls(root) {
  const problems = [];
  const files = filesIn(root, ['src', 'sections', 'snippets', 'layout'], ['.ts', '.js', '.liquid']);

  for (const file of files) {
    linesOf(file).forEach((line, index) => {
      if (!HARDCODED_ASSET_URL.test(line)) {
        return;
      }
      problems.push(
        violation(
          'asset-url',
          relativeTo(root, file),
          index + 1,
          'hand-written /assets/ URL; publish it from Liquid with `asset_url` and read that value',
        ),
      );
    });
  }
  return problems;
}

/** Run every rule over a theme root. */
export function lintTheme(root = ROOT) {
  const violations = [
    ...checkHexColours(root),
    ...checkForeignBrands(root),
    ...checkProductsConcat(root),
    ...checkJson(root),
    ...checkInlineScripts(root),
    ...checkAssetUrls(root),
  ];
  return violations.sort(
    (a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.rule.localeCompare(b.rule),
  );
}

function writeFixture(root, path, body) {
  const absolute = join(root, path);
  mkdirSync(join(absolute, '..'), { recursive: true });
  writeFileSync(absolute, body);
}

function cleanThemeFixture(root) {
  writeFixture(
    root,
    'assets/clickblades-tokens.css',
    ':root { --cb-blue: #2463af; }\n',
  );
  writeFixture(
    root,
    'assets/cb-storefront.css',
    '.a { color: var(--cb-blue); }\n.b { background: linear-gradient(var(--cb-yellow-top), var(--cb-yellow-bottom)); }\n',
  );
  writeFixture(
    root,
    'sections/cb-hero.liquid',
    '<section class="cb-card"><svg viewBox="0 0 1 1"><path fill="currentColor" d="M0 0"/></svg></section>\n{% schema %}\n{"name":"Hero","settings":[]}\n{% endschema %}\n',
  );
  writeFixture(
    root,
    'layout/theme.liquid',
    '<!doctype html><html><body><main>{{ content_for_layout }}</main><script type="application/ld+json">{}</script><script src="{{ \'cb-app.js\' | asset_url }}" defer></script></body></html>\n',
  );
  writeFixture(root, 'config/settings_schema.json', '[{"name":"theme_info"}]\n');
  writeFixture(root, 'locales/en.default.json', '{"general":{"page":"Page"}}\n');
  writeFixture(
    root,
    'templates/index.json',
    '{"sections":{"a":{"type":"cb-hero"}},"order":["a"]}\n',
  );
  writeFixture(
    root,
    'sections/header-group.json',
    '{"type":"header","name":"Header","sections":{},"order":[]}\n',
  );
  writeFixture(
    root,
    'snippets/cb-price.liquid',
    '{%- for product in collection.products -%}{{ product.price | money }}{%- endfor -%}\n',
  );
  writeFixture(
    root,
    'src/app.ts',
    'export const label = "wiper blade";\n',
  );
  writeFixture(
    root,
    'data/clickblades-adaptors.csv',
    'position,connector_code,adaptor_label\nfront,aero,Hook A1\n',
  );
  writeFixture(
    root,
    'docs/clickblades-matt-adaptor-map.csv',
    'position,connector_code,adaptor_label\nfront,aero,Hook A1\n',
  );
}

function brokenThemeFixture(root) {
  writeFixture(root, 'assets/clickblades-tokens.css', ':root { --cb-blue: #2463af; }\n');
  // Rule 1: a literal colour outside the token sheet.
  writeFixture(root, 'assets/cb-extra.css', '.x { border-color: #ccc; }\n');
  writeFixture(root, 'sections/cb-bad-colour.liquid', '<p style="color: #1a1a1a">x</p>\n');
  // Rule 2: a foreign brand, in mixed case, in storefront, data and docs.
  writeFixture(root, 'sections/cb-brand-leak.liquid', '<p>Genuine UniWiper fitment</p>\n');
  writeFixture(root, 'src/brand.ts', 'export const partner = "ezyfit";\n');
  writeFixture(
    root,
    'data/clickblades-adaptors.csv',
    'position,connector_code,reference_connector_img\nfront,aero,https://www.uniwiper.com.au/wp-content/uploads/aero.png\n',
  );
  writeFixture(
    root,
    'docs/clickblades-matt-adaptor-map.csv',
    'position,connector_code,fitting_video_url\nfront,aero,/wp-content/uploads/aero.mp4\n',
  );
  // Rule 3: the ProductsDrop concat footgun.
  writeFixture(
    root,
    'snippets/cb-products.liquid',
    '{%- assign list = collection.products | concat: other -%}\n',
  );
  // Rule 4: broken template JSON and broken schema.
  writeFixture(root, 'templates/broken.json', '{"sections": {]\n');
  writeFixture(
    root,
    'sections/cb-bad-schema.liquid',
    '<div></div>\n{% schema %}\n{"name": "Bad", "settings": [}\n{% endschema %}\n',
  );
  // Rule 5: a raw script blob.
  writeFixture(
    root,
    'sections/cb-script.liquid',
    '<div></div>\n<script>console.log("hello")</script>\n',
  );
  // Rule 6: a runtime asset URL typed by hand instead of built by Liquid.
  writeFixture(
    root,
    'src/cb-index-url.ts',
    "export const INDEX_URL = '/assets/cb-fitment-index.json';\n",
  );
}

/** Prove every rule fires on a broken fixture and stays quiet on a clean one. */
export function selfTest() {
  const sandbox = mkdtempSync(join(tmpdir(), 'cb-lint-'));
  const clean = join(sandbox, 'clean');
  const broken = join(sandbox, 'broken');
  mkdirSync(clean, { recursive: true });
  mkdirSync(broken, { recursive: true });

  const failures = [];
  try {
    cleanThemeFixture(clean);
    brokenThemeFixture(broken);

    const cleanProblems = lintTheme(clean);
    if (cleanProblems.length > 0) {
      failures.push(
        `clean fixture reported ${String(cleanProblems.length)} violation(s): ${cleanProblems
          .map((problem) => `${problem.rule} ${problem.file}:${String(problem.line)}`)
          .join(', ')}`,
      );
    }

    const brokenProblems = lintTheme(broken);
    const expected = [
      ['token-colour', 'assets/cb-extra.css'],
      ['token-colour', 'sections/cb-bad-colour.liquid'],
      ['foreign-brand', 'sections/cb-brand-leak.liquid'],
      ['foreign-brand', 'src/brand.ts'],
      ['foreign-brand', 'data/clickblades-adaptors.csv'],
      ['foreign-brand', 'docs/clickblades-matt-adaptor-map.csv'],
      ['products-concat', 'snippets/cb-products.liquid'],
      ['json-schema', 'templates/broken.json'],
      ['json-schema', 'sections/cb-bad-schema.liquid'],
      ['inline-script', 'sections/cb-script.liquid'],
      ['asset-url', 'src/cb-index-url.ts'],
    ];
    for (const [rule, file] of expected) {
      const hit = brokenProblems.some((problem) => problem.rule === rule && problem.file === file);
      if (!hit) {
        failures.push(`rule ${rule} did not catch ${file}`);
      }
    }
    for (const rule of RULES) {
      const hit = brokenProblems.some((problem) => problem.rule === rule);
      if (!hit) {
        failures.push(`rule ${rule} caught nothing in the broken fixture`);
      }
    }
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }

  return failures;
}

function readSelfTestArg(argv) {
  return argv.includes('--self-test');
}

function main() {
  const argv = process.argv.slice(2);

  if (readSelfTestArg(argv)) {
    const failures = selfTest();
    if (failures.length > 0) {
      for (const failure of failures) {
        console.error(`FAIL ${failure}`);
      }
      console.error(`lint self-test: ${String(failures.length)} failure(s)`);
      process.exit(1);
    }
    console.log(`lint self-test: all ${String(RULES.length)} rules catch their fixture, clean fixture passes`);
    return;
  }

  const violations = lintTheme(ROOT);
  if (violations.length > 0) {
    for (const problem of violations) {
      console.error(`${problem.file}:${String(problem.line)}  ${problem.rule}  ${problem.message}`);
    }
    console.error(`lint: ${String(violations.length)} violation(s)`);
    process.exit(1);
  }
  console.log(`lint: no violations across ${String(RULES.length)} rules`);
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
