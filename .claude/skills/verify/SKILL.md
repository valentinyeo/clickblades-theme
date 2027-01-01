---
name: verify
description: Prove a Click Blades change on the real storefront, the way a customer meets it, before shipping. Node gates plus the GitHub-hosted Playwright run at 390x844 and 1440x900, with screenshots. Use for any change to sections, snippets, layout, templates, tokens, CSS, src/ or data/.
---

# Verify Click Blades

Click Blades is a live shop: a customer searches their car, opens its page, picks a
kit and checks out. Verification drives that path against the real storefront. It has
three parts, in this order, and stops at the first failure:

1. the free Node gates in this checkout;
2. the GitHub-hosted Playwright run, which drives the store in Chromium at a phone
   width and a desktop width, against the published theme or an unpublished draft,
   and saves screenshots;
3. the live storefront and Theme Editor, when a human wants to look with their own eyes.

No browser runs on the shared VPS. Compiling, and every Playwright run, happen on
GitHub Actions: `.github/workflows/ci.yml` for the gates and
`.github/workflows/verify-live.yml` for the browser run.

Store: `click-blades-v0qnjz9h.myshopify.com`. Shared preview theme: `#189884399866`.
The published theme is the live shop and this skill never publishes to it.

## 1. Node gates

Run from the repo root. Every one of these is free and takes seconds.

```bash
npm ci
npm run typecheck
npm run build:js          # writes assets/cb-app.js; commit the rebuilt file
npm run build:data        # writes assets/cb-fitment-index.json and docs/*.csv
npm run lint              # tokens, foreign brands, Liquid rules, JSON schemas
npm test                  # preview link, compiler, linter self-tests, all suites
node --experimental-strip-types .claude/skills/formal-fitment-cart/scripts/verify-invariants.mjs
```

`npm run build:data` must leave `git status` clean on `assets/cb-fitment-index.json`
and `docs/`: CI fails when the generated files drift from `data/`.

Before blaming a file, run the read-only preflight
`.claude/skills/verify/scripts/doctor.mjs`. It prints `OK`, `WARN`, `SKIP` or `FAIL`
per check and exits non-zero only on `FAIL`.

## 2. Live browser proof on GitHub

`scripts/verify-live.mjs` opens Chromium twice: 390x844 with `isMobile: true`, and
1440x900. It unlocks `/password` with the `SHOPIFY_STOREFRONT_PASSWORD` secret when the
shop asks for one, binds the context to a draft theme when one is named, then drives
ten journeys on both sizes.

| Journey | What must be true |
| --- | --- |
| Home page `/` | all 82 makes load in `[data-cb-make]`, `.cb-header__logo` and `.cb-hero__bg` finish loading, `[data-cb-trust-strip]` is visible with 0px overflow, moving `[data-cb-rain-range]` moves `--cb-wipe-pos` on `[data-cb-rain-slider]`, every photo in `[data-cb-editorial]` loads, `[data-cb-home-reviews]` is visible, `.cb-announce` is one line (`<= 44px` tall), `[data-cb-header-search-toggle]` is visible with `aria-expanded="false"` and `[data-cb-header-input]` is still hidden, on the phone the make, model and year selects and `.cb-finder__submit` each end at or above 660px with the page scrolled to the top, `overflow-x: clip` on `html` and `body` is lifted before measuring, `document.scrollWidth` and `body.scrollWidth` are both `<= window.innerWidth`, every visible section, card, header, stage and footer box ends inside the screen, and no box scrolls sideways except `.cb-compare` and `.cb-sizes__scroll`, each only while its own box ends on screen |
| Hero finder, steps 1 to 3 | picking `Toyota` fills `[data-cb-model]`, picking `Hilux` makes `[data-cb-year-visual]` visible with four `[data-cb-generation]` rows, each a real `<a href="/search?car=...">`, the page carries no `[data-cb-result]`, and pressing the 2015-2026 Ute row lands on `/search?car=toyota-hilux-2015-2026-ute` |
| Popular quick pick | pressing the Ford Ranger `[data-cb-chip]` sets `[data-cb-make]` to `Ford` and `[data-cb-model]` to `Ranger`, shows eight generation rows, stays on `/`, and a year shared by four Rangers narrows the list instead of opening one |
| Finder submit | picking the 2019 `Hyundai i30` year opens `/search?car=hyundai-i30-2017-2026-pd-hatch`, and pressing `Find My Blades` on the single-generation `Alfa Romeo Giulia` opens `/search?car=alfa-romeo-giulia-2016-2023` |
| Header search | tapping `[data-cb-header-search-toggle]` opens the overlay with 0px page jump, shows and focuses `[data-cb-header-input]` and sets `aria-expanded="true"`, typing `Hilux` opens `[data-cb-header-results]` with `[data-cb-header-pick]` rows, and the first row lands on `/search?car=toyota-hilux-2015-2026-ute` |
| Front-only car `/search?car=toyota-hilux-2015-2026-ute` | `[data-cb-kit-title]` names the car, `.cb-vehicle-card` is visible, on the phone both `.cb-vehicle-card` and `[data-cb-kit-title]` sit above the fold in order Car Card -> H1 -> Stage -> Purchase, `[data-cb-diagram-beam="driver"]` draws the curved beam blade, `[data-cb-diagram-row="rear"]` is **not** visible, exactly one `.cb-faq` section is visible, no horizontal overflow, and `.cb-product__grid` has one column on the phone and two on the desktop |
| Car photo | with a non-empty `<meta name="cb-car-images-key">`, `.cb-vehicle-card .cb-car-thumb img` finishes loading with `complete === true` and `naturalWidth > 0` before the car page screenshot is taken; with no key the run reports `SKIP` because the theme draws the silhouette instead |
| Installation Video | pressing `[data-cb-video-open]` shows `[data-cb-video-modal]` with its three fitting steps, and `[data-cb-video-close]` hides it again |
| Rear-wiper car `/search?car=mazda-cx-5-2017-2026-kf` | on Standard Beam `[data-cb-kit-select]` offers exactly `front` and `front-rear`, and choosing `front-rear` shows `[data-cb-diagram-photo-row="rear"]` with the `cb-blade-rear.png` studio photo loaded (`complete === true` and `naturalWidth > 0`) |

Run it against the published theme:

```bash
gh workflow run verify-live.yml
gh run list --workflow=verify-live.yml --limit 1     # take the run id
gh run view <run-id> --log                           # the PASS/FAIL lines
```

Run it against an unpublished draft theme, before anyone publishes it:

```bash
gh workflow run verify-live.yml -f preview_theme_id=189884399866
```

That input becomes `PREVIEW_THEME_ID` in the job. With a numeric id the script visits
`${STORE_URL}/?preview_theme_id=<id>` right after unlocking `/password`, so Shopify's
preview cookie binds the whole context to that draft for the home page, the header
search and both car pages. The requested id is written at the top of `report.txt`, and
when the shop exposes `window.Shopify.theme.id` the run also PASSes or FAILs on the id
that really answered.

Optional input: `gh workflow run verify-live.yml -f store_url=https://<store>`.
Screenshots and `report.txt` come back as the `verify-live-screenshots` artifact,
uploaded even when the run fails:

```bash
gh run download <run-id> --name verify-live-screenshots --dir .audit/verify-live
```

The artifact holds eight files: `home-mobile-390.png`, `home-fold-mobile-390.png` (the
first phone screen, unscrolled), `home-desktop-1440.png`,
`hilux-mobile-390.png`, `hilux-desktop-1440.png`, `cx5-mobile-390.png`,
`cx5-desktop-1440.png` and `report.txt`. `report.txt` opens with the store URL and the
theme that was asked for, then one `PASS`, `FAIL`, `SKIP` or `INFO` line per event. A
local `.audit/` directory is gitignored scratch, never evidence you send to someone.

`scripts/verify-live.mjs` needs Playwright, which the workflow installs. Running it
from this checkout means installing Playwright here, which this repo does not do: a
shared VPS never runs a browser. Use the workflow.

## 3. The live storefront and Theme Editor

A human looks at the result with their own eyes through the live storefront at
`https://click-blades-v0qnjz9h.myshopify.com` (password `clickshades`), or edits the
draft in the Theme Editor at
`https://admin.shopify.com/store/click-blades-v0qnjz9h/themes/189884399866/editor`.

```bash
npm run push -- --theme 189884399866
```

`scripts/push-theme.mjs` pushes with the Shopify CLI and refuses the live theme unless
`--allow-live` is passed. The `?preview_theme_id=` form is for the Playwright run only,
where the script and the storefront cookie handle the password itself.

Order of work on a theme change: push to `#189884399866`, run the workflow with
`-f preview_theme_id=189884399866` and read the PASS lines, then publish, then run it
once more with no input so the live shop is proved too.

## Real selectors

These are the hooks that exist today. A journey that asserts anything else is testing
a scaffold that is not on the page.

| Selector | Lives in | Proves |
| --- | --- | --- |
| `[data-cb-header-search-toggle]`, `[data-cb-header-search-panel]`, `[data-cb-header-search-close]` | `sections/cb-header.liquid`, `src/header-search.ts` | the search icon, the row it opens under the header (hidden until tapped) and its close button |
| `[data-cb-header-search]`, `[data-cb-header-input]`, `[data-cb-header-results]`, `[data-cb-header-pick]` | `sections/cb-header.liquid`, `src/header-search.ts` | the car search on every page and the row it opens |
| `[data-cb-cart-count]`, `[data-cb-drawer-open]` | `sections/cb-header.liquid`, `src/cart-drawer.ts` | the cart count and the slide-over cart |
| `[data-cb-make]`, `[data-cb-model]`, `[data-cb-year]`, `[data-cb-status]`, `[data-cb-year-visual]` | `sections/cb-hero.liquid`, `src/finder.ts` | the make, model and year picker |
| `[data-cb-editorial]`, `[data-cb-rain-slider]`, `[data-cb-rain-range]` | `sections/cb-au-conditions.liquid`, `src/rain-slider.ts` | the home page photo splits and the worn against clear wipe |
| `[data-cb-home-reviews]` | `sections/cb-reviews.liquid` | the home page reviews band, app reviews or the labelled sample layout |
| `[data-cb-makes]`, `[data-cb-makes-list]` | `sections/cb-makes-grid.liquid`, `src/makes.ts` | all 82 makes on the home page, inside the closed `details.cb-makes__disclosure` |
| `[data-cb-search]`, `[data-cb-suggestions]` | `sections/cb-shop-by-make.liquid` | the Shop by Make page search and its suggestions; the home hero has none, the header icon is its search |
| `[data-cb-car-preview-host]` | `sections/cb-product.liquid` | the car page, hidden until `?car=` resolves |
| `[data-cb-product]`, `[data-cb-kit-title]`, `[data-cb-vehicle-card-title]` | `sections/cb-product.liquid`, `src/product-page.ts` | the page a car opens, its H1 and its vehicle card |
| `[data-cb-kit-select]`, `[data-cb-kit-key]`, `[data-cb-add]`, `[data-cb-status]` | `sections/cb-product.liquid`, `src/product-page.ts` | the kit chooser, Add to cart and the message it prints |
| `[data-cb-sticky-atc]`, `[data-cb-sticky-price]`, `[data-cb-sticky-label]`, `[data-cb-sticky-add]` | `snippets/cb-sticky-atc.liquid`, `src/product-page.ts` | the phone Add to cart bar, shown only once `[data-cb-add]` is above the screen and hidden behind the open cart |
| `[data-cb-in-stock]` | `sections/cb-product.liquid`, `src/product-page.ts` | the In Stock words beside the price, hidden when the chosen kit is out of stock |
| `[data-cb-product-reviews]` | `snippets/cb-product-reviews.liquid` | the car page reviews band, app reviews or the labelled sample layout |
| `[data-cb-diagram-row="driver\|passenger\|rear"]` | `snippets/cb-car-preview-stage.liquid` | the blade drawing; the rear row must be hidden on a front-only car |
| `[data-cb-video-open]`, `[data-cb-fitting-steps]` | `snippets/cb-car-preview-stage.liquid`, `src/product-page.ts` | the Installation Video tile and the fitting steps the modal fills |
| `[data-cb-video-modal]`, `[data-cb-video-close]` | `snippets/cb-car-video-modal.liquid`, `src/product-page.ts` | the fitting guide dialog and its close button |
| `[data-cb-blade-style="standard\|spray"]`, `[data-cb-spray-callout]`, `[data-cb-kit-pill]` | `snippets/cb-blade-style.liquid`, `snippets/cb-car-preview-stage.liquid`, `src/product-page.ts` | the blade style toggle, its spray callout and the stage pill it rewrites |
| `[data-cb-stage-view]`, `[data-cb-blade-3d-panel]`, `[data-cb-blade-3d]` | `snippets/cb-car-preview-stage.liquid`, `src/blade-3d.ts` | the `3D Blade View` tile, the panel it opens and the viewer painted inside it |
| `[data-cb-blade-3d-tab]`, `.cb-showcase3d__view`, `[data-cb-spray-media]` | `sections/cb-3d-showcase.liquid`, `snippets/cb-car-video-modal.liquid`, `src/blade-3d.ts` | the optional 3D section tabs (not on the home page) and the spray media hook in the fitting modal |
| `[data-cb-contact-host]`, `[data-cb-contact-vehicle]`, `[data-cb-contact-style]` | `sections/cb-contact.liquid`, `src/contact.ts` | the vehicle-prefilled contact form and the `/search?contact=1` fallback |
| `meta[name="cb-blade-3d-standard\|spray\|rear"]` | `layout/theme.liquid`, `src/blade-3d.ts` | the three optional `.glb` model URLs the viewer reads |
| `[data-cb-related-heading]` | `sections/cb-product.liquid` | related models for the same make |
| `[data-cb-generation]`, `[data-cb-chip]` | `src/finder.ts`, `sections/cb-hero.liquid` | the step 3 generation rows and the popular chips |
| `meta[name="cb-car-images-key"]`, `.cb-car-thumb` | `layout/theme.liquid`, `src/car-images.ts` | the published CarImages key and the car photo or silhouette tile it drives |
| `.cb-compare` | `sections/cb-direct-value.liquid` | the comparison table, one of the two boxes allowed to scroll sideways |
| `.cb-sizes__scroll` | `src/product-page.ts`, `assets/cb-storefront.css` | the Sizes and SKUs table and the pick slip on a phone: the box stays on screen and its contents scroll |

## Evidence

Keep two kinds, both cheap:

1. the workflow run URL and its screenshot artifact, which prove the customer path at
   390px and 1440px;
2. `.audit/verify/<YYYY-MM-DDTHH-MM-SSZ>/` for the Node proof of the same change:
   `lint.txt`, `tests.txt`, `doctor.txt`, `invariants.txt`.

A proof shows the customer action and the state it produced: the car the search
opened, the screenshot with no sideways scroll, the kit option that prices itself.
A green exit code alone is not proof.

## Gotchas

- `overflow-x: clip` on `html, body` is a backstop, not the fix, and it can hide a
  real mobile overflow. `scripts/verify-live.mjs` therefore sets `overflow-x: visible`
  on `html` and `body` inside the page, measures, and restores both in `finally`. A
  page passes only when no visible box ends past `window.innerWidth` with the clip
  lifted, and only when no element scrolls sideways unless it sits in `.cb-compare` or
  `.cb-sizes__scroll` and that box itself ends on screen. If a run fails here after a
  change, the clip was hiding the box; fix the box, do not hide it.
- A CarImages key rides in the photo URL as `?key=...`, so `scripts/verify-live.mjs`
  redacts it to `key=REDACTED` before any `src`, console line or check detail reaches
  `report.txt` or the CI log. A key that appears in the artifact is a bug in the script.
- The only console message the run ignores is Shopify's own Shop Pay iframe noise on
  the password-protected store (`Framing 'https://shop.app/' violates` plus the paired
  `shop.app` 403). Every theme, script, asset, CarImages and uncaught JS error still
  fails the run.
- A stylesheet that puts `overflow-x` back with `!important` would defeat that lift and
  turn the measurement into a false pass, so the run checks that the lift took effect
  before it trusts any width.
- `box-sizing: border-box` is set for every element at the top of
  `assets/cb-storefront.css`. A new full-width box with padding does not need its own
  copy of the rule, and a stylesheet loaded after this one must not undo it.
- The blade drawing hides the rear row with the `hidden` attribute, an inline
  `display: none` and a `[data-cb-diagram-row][hidden]` rule, because an SVG `g` does
  not obey the HTML `hidden` attribute. It also shrinks the `viewBox` to
  `0 0 300 105` for a front-only car and `0 0 300 150` when the car has a rear wiper.
- Every SKU still carries the `0000000000000` sentinel, so a real cart add is refused
  with `unbound-variant`. That is rule 6 of `CLAUDE.md` working. Bind ids in memory in
  a Node test; never soften the guard so a browser can complete an add.
- `shopify theme push` without `--theme` targets the published theme. Always go through
  `npm run push`, which passes the id, ignores `config/settings_data.json` so a code
  push cannot wipe the merchant's Theme Customizer settings, and prints the preview link.
- The preview theme is shared. Do not publish it, do not delete it, and do not reset it
  without saying so in the evidence.
- A draft theme id that does not exist on the shop makes Shopify serve the published
  theme with no warning. That is why the run writes the id it asked for at the top of
  `report.txt`, and why it checks `window.Shopify.theme.id` whenever the shop exposes
  it. Read that line before you believe the run tested the draft.

## Helpers

- `scripts/verify-live.mjs`: the Playwright run above, Chromium at 390x844 and 1440x900,
  against the published theme or a draft named by `PREVIEW_THEME_ID`.
- `.github/workflows/verify-live.yml`: the workflow that runs it, takes `store_url` and
  `preview_theme_id`, and uploads the eight screenshots plus `report.txt`.
- `.github/workflows/ci.yml`: typecheck, build, lint, tests, Shopify theme check, package.
- `.claude/skills/verify/scripts/doctor.mjs`: the read-only preflight.
- `.claude/skills/verify/features/`: one file per customer-facing feature, with its own
  observable end state; `README.md` is the map.
- `.claude/skills/formal-fitment-cart/scripts/verify-invariants.mjs`: proves every
  vehicle and SKU still reaches the cart guard it is meant to hit.
- `scripts/lint-theme.mjs`, `scripts/build-catalog.mjs`: the static rules and the data
  compiler, both with `--self-test`.
- `tests/car-images-search.test.mjs`, `tests/fitment-cart.test.mjs`,
  `tests/preview-link.test.mjs`, `tests/storefront.test.mjs`, `tests/contract.test.mjs`,
  `tests/storefront-state.tear.test.mjs` (the random make, model, year and kit walk
  through `@anomaly/tear`).
