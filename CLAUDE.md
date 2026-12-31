# Click Blades theme

Shopify Online Store 2.0 theme for **click-blades-v0qnjz9h.myshopify.com** (Australia, AUD).

The theme is the public shopfront for Click Blades wiper blades. It covers 2,506 Australian
vehicle fitments and 73 physical blade SKUs. Copy, colours and motion follow Click Shades,
served through one token sheet. Nothing in this repo may name a partner or competitor brand.

## The four layers

A change is not done until every layer below still passes. Each layer has one command that
enforces it. Run that command, not a hand check.

| Layer | What it owns | Enforcer |
| --- | --- | --- |
| 1. Design tokens | `assets/clickblades-tokens.css` is the only place a colour, font, radius or shadow exists | `npm run lint` (rule 1) |
| 2. Strict TypeScript | `src/` compiles to `assets/cb-app.js`; no JavaScript lives in Liquid | `npm run typecheck` (plus `npm run build:js`) |
| 3. Static linter | `scripts/lint-theme.mjs` blocks hardcoded hex, foreign brands, Liquid concat footguns, bad JSON, inline scripts and hand-written `/assets/` URLs | `npm run lint` |
| 4. Data compiler + CI | `scripts/build-catalog.mjs` turns `data/*.csv` into the fitment index and Shopify CSVs; GitHub Actions runs every gate | `npm run build:data` and `npm test` |

Store handle: `click-blades-v0qnjz9h.myshopify.com`.

## Rules

1. **Tokens only.** Never write a hex colour outside `assets/clickblades-tokens.css`. Use
   `var(--cb-blue)` and friends, including inside inline SVG (`fill="currentColor"` preferred).
2. **Blue and yellow only.** Brand blue `--cb-blue` for links and active states, flat yellow
   `--cb-yellow` for the one primary button on a screen, white cards on soft light surfaces. No third accent colour.
3. **Poppins only.** One font family in two weights, 400 and 600, loaded once in
   `layout/theme.liquid`. No second webfont.
4. **No JavaScript in Liquid.** All behaviour lives in `src/` and ships as `assets/cb-app.js`.
   A `<script>` tag is allowed only with `type="application/json"` or
   `type="application/ld+json"`.
5. **No foreign brands.** The words for our partner, the old sunshade business and every
   competitor are banned in `sections/`, `snippets/`, `layout/`, `templates/`, `assets/`
   and `src/`. Rule 2 of the linter fails the build on a match.
6. **Never trust an unbound variant.** `src/cart.ts` refuses to build a `/cart/add.js`
   payload when a SKU has no numeric Shopify variant id. Fill the ids, do not soften the check.
7. **Data is generated.** Edit `data/*.csv`, then run `npm run build:data`. Never hand-edit
   `assets/cb-fitment-index.json` or `docs/*.csv`.
8. **One section, one job.** Sections carry a valid `{% schema %}` and stay under 300 lines.
9. **Test the observable.** Tests in `tests/` assert cart payloads and fitment results a
   customer can see, not private helpers.
10. **Package, do not hand-zip.** `npm run package` writes `dist/clickblades-theme.zip` with
    theme directories only.

## Layout

- `assets/` design tokens and built storefront CSS/JS
- `config/` theme settings schema and data
- `data/` source CSVs, the only hand-edited data
- `docs/` generated Shopify import CSVs and staff sheets
- `layout/` the single theme layout
- `locales/` English copy
- `scripts/` data compiler, linter, packager
- `sections/` sections and section groups
- `snippets/` shared Liquid fragments
- `src/` strict TypeScript
- `templates/` JSON templates
- `tests/` Node test suite

## Commands

```
npm ci            # install the pinned toolchain
npm run typecheck # tsc --noEmit, strict
npm run build:js  # src/index.ts -> assets/cb-app.js
npm run build:data# data/*.csv -> assets/cb-fitment-index.json + docs/*.csv
npm run lint      # theme linter (6 rules); --self-test proves each rule catches a fixture
npm test          # linter self-test, compiler self-test, fitment and cart tests
npm run package   # dist/clickblades-theme.zip
shopify theme check --fail-level error
```

## Rule table

Every rule above has one enforcer. Run the enforcer, not a hand check. A rule with no
enforcer is a repeat correction waiting to happen, so fix it at the highest level in the
same change that adds the rule.

| Rule | Enforcer |
| --- | --- |
| 1. Tokens only | `npm run lint` (rule `token-colour`) |
| 2. Blue and yellow only | No automated check. Any new colour must be a token in `assets/clickblades-tokens.css`, and adding one is a design review |
| 3. Poppins only | `tests/contract.test.mjs` holds the two weights. `--cb-font` in the token sheet is the only family, loaded once in `layout/theme.liquid` |
| 4. No JavaScript in Liquid | `npm run lint` (rule `inline-script`) |
| 5. No foreign brands | `npm run lint` (rule `foreign-brand`) |
| 6. Never trust an unbound variant | `npm run typecheck`, `tests/fitment-cart.test.mjs` |
| 7. Data is generated | CI runs `npm run build:data`, then `git diff --exit-code -- assets/cb-fitment-index.json docs` |
| 8. One section, one job | `npm run lint` (rule `json-schema`) proves every schema parses. The 300-line cap has no automated check |
| 9. Test the observable | Review of `tests/` in the PR; a test that passes when the behaviour breaks is a bug |
| 10. Package, do not hand-zip | `npm run package` |
| 11. Direct 1-click preview link on every visual update | `npm run push`, `npm run preview-link`, `tests/preview-link.test.mjs` (never send bare dev-store URLs, `?preview_theme_id=`, or ask for storefront passwords) |
