---
name: verify
description: Drive the Click Blades storefront the way a customer does — header, hero, car finder and kit cart — on the preview theme at click-blades-v0qnjz9h.myshopify.com, and capture proof before shipping. Use for any change to sections, snippets, layout, tokens, src/ or data/.
---

# Verify Click Blades

The store is customer-facing: a person finds their car, adds the right blades to a
real cart and checks out. Verification drives that path on a preview theme, never on
the published theme. Run the steps in order and stop at the first failure.

## Launch

1. `shopify theme list --store click-blades-v0qnjz9h.myshopify.com` and confirm the
   theme `#189884399866` is listed. That theme is the shared preview, the only theme
   this skill ever writes to.
2. Push the branch to it:
   `shopify theme push --store click-blades-v0qnjz9h.myshopify.com --theme 189884399866`.
   Add `--only sections/cb-hero.liquid` to push one changed file faster.
3. Open the 1-click preview:
   `https://click-blades-v0qnjz9h.myshopify.com/admin/themes/189884399866/preview`.
   For a scripted check use the storefront with the preview parameter:
   `curl -sL "https://click-blades-v0qnjz9h.myshopify.com/?preview_theme_id=189884399866"`.
4. Ready means usable, not merely reachable: the HTML carries `data-cb-section="hero"`,
   `.cb-title` with the section heading, and `[data-cb-cart-count]` in the header.
   If the heading is empty or the cart count is missing, the push landed broken.

Never run `shopify theme publish` and never push without `--theme`. The published
theme is the shop's live checkout.

## Doctor

Run `.claude/skills/verify/scripts/doctor.mjs` from the repo root. It is read-only and
prints one line per check as `OK`, `WARN`, `SKIP` or `FAIL`, then exits non-zero when
anything failed. It proves the theme files, the token sheet, the compiled fitment
index and the theme linter are all still sound, and reports whether the Shopify CLI
is installed and whether theme `#189884399866` is visible to it. Run it first whenever
a preview looks wrong, so a missing file is not blamed on Shopify.

## Drive

Harness: `curl` for server-rendered markup, plain `node` for the exact TypeScript the
browser runs from `assets/cb-app.js`. No browser automation is needed to prove the
payload rules.

1. Header and hero hooks:
   `curl -sL "https://click-blades-v0qnjz9h.myshopify.com/" | grep -o 'data-cb-cart-count\|data-cb-section="hero"\|cb-btn--primary'`
   expects the cart count hook, the hero section hook and the primary button.
2. Cart payload, in Node: `node --experimental-strip-types -e "import('./src/cart.ts').then(async (m) => { const index = JSON.parse(require('node:fs').readFileSync('assets/cb-fitment-index.json')); const v = index.vehicles[0]; try { console.log(JSON.stringify(m.buildCartAdd(index, v, { includeRear: true }))); } catch (e) { console.log(e.code); } })"`.
   With today's unbound data this prints `unbound-variant`, which is the correct
   refusal, not a bug.
3. Vehicle lookup in Node: import `src/fitment.ts` and call `findVehicles(index, { make: 'Toyota', model: 'Hilux' })`;
   every match must carry a non-zero `front.driver.sku` and a `label` the customer sees.
4. Cart line properties after an add: `Fits Vehicle`, `Position` and `Adaptor` are the
   three properties `/cart/add.js` receives, and `src/index.ts` refreshes
   `[data-cb-cart-count]` from `/cart.js` once Shopify accepts the lines.
5. Picker hooks, when a section renders the form: `[data-cb-fitment]`, `[data-cb-make]`,
   `[data-cb-model]`, `[data-cb-year]`, `[data-cb-status]`, plus `window.ClickBlades`.
   No section renders them yet; `src/index.ts` mounts the picker only when
   `[data-cb-fitment]` is on the page.

## Evidence

Write every proof under `.audit/verify/<YYYY-MM-DDTHH-MM-SSZ>/` so it survives cleanup:
`doctor.txt` (the doctor output), `lint.txt` (the linter output), `hero.html` (the
curl body), `cart-payload.json` (the built payload) and `hero.png` (the preview
screenshot). A proof must show the customer action and the resulting state: the
payload that would be posted and the cart count that changed, not just a green exit
code. Use the real preview theme and real cart, and name the theme id in the evidence.
`node scripts/lint-theme.mjs` and `node scripts/build-catalog.mjs` are part of the
proof: the first enforces tokens and Liquid rules, the second re-derives the index and
fails when the shipped JSON drifts from `data/`.

## Cleanup

Stop only the processes this run started, by the id it recorded, never by process
name. Leave theme `#189884399866` in place: it is the shared preview other work also
uses, so do not delete it and do not reset it to main without a push. Keep the
`.audit/verify/` directory; cleanup removes scratch files and processes, never proof.
Scratch JSON pulled from the storefront goes in the evidence folder or is deleted.

## Helpers

- `.claude/skills/verify/scripts/doctor.mjs` — the read-only preflight described above.
- `.claude/skills/verify/features/README.md` — the feature map this skill drives, with
  one file per feature and the exact observable end state.
- `node scripts/lint-theme.mjs` — five lint rules over the storefront files.
- `node scripts/build-catalog.mjs` — compiler self-check with no `--build`, so it never
  rewrites generated data.
- `node --test tests/fitment-cart.test.mjs` — the fitment and cart suite.
