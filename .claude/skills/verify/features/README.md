# Click Blades feature map

One file per customer-facing feature, written from the customer's side. Each file has
the same four sections: `Sub-features`, `How to get to it (user POV)`,
`Driving it with Node + curl`, and `Gotchas`.

The map exists so a proof never drives only the convenient entry point. When a feature
gains a surface, add it to the feature's file, not to a new skill.

| Feature | Surface | File |
| --- | --- | --- |
| Car finder | hero make, model and year picker, popular chips, header search and live search suggestions over the fitment index | `car-finder.md` |
| Header and theme shell | the sticky header, its cart count, the header search form and the token sheet the whole storefront reads | `theme-preview.md` |
| Live car page | `/search?car=<id>` and `/products/<handle>`: two-column kit page, blade stage, related models | `live-car-page.md` |
| Kit cart | the blade lines, kit chooser and adaptor note a kit adds to the Shopify cart | `kit-cart.md` |
| Blade styles and 3D viewer | the Standard Beam and Spray Wiper toggle, the spray callout and pick slip line, and the drag-to-rotate 3D blade on the home page and every car page | `blade-styles-3d.md` |
| Out of stock | the `Stock & Availability` theme settings, the `cb-oos` meta tags, the car page Out of stock badge and the Notify Me contact flow | `out-of-stock.md` |
| Exact-fit request | the vehicle-prefilled contact form on `/pages/contact` and on the `/search?contact=1` fallback | `contact-request.md` |
| Theme preview | pushing a branch to preview theme `#189884399866` and reading it back | `theme-preview.md` |

Harness for all of them: `curl` and plain `node` against the same TypeScript the browser
runs, plus the GitHub-hosted Playwright run in `scripts/verify-live.mjs` for anything a
customer sees on a phone. Run it with `gh workflow run verify-live.yml -f
preview_theme_id=<id>` to drive an unpublished draft theme, or with no input to drive
the live one. The preflight is `.claude/skills/verify/scripts/doctor.mjs`.

Repo gates that back the proof: `node scripts/lint-theme.mjs` (tokens, inline scripts,
foreign brands), `node scripts/build-catalog.mjs --self-test` (the index still compiles
from `data/`), `node --test tests/car-images-search.test.mjs` (car photo URL, live
car page link, header search matching, car page layout and copy),
`node --test tests/emil-craft.test.mjs` (touch, press, overlay motion, focus rings,
reduced motion and mobile-native hygiene) and
`node --test tests/storefront-state.tear.test.mjs` (a seeded `@anomaly/tear` walk over
random make, model, year, kit and add sequences on the shipped 2,505-car index) and
`node --test tests/stock.test.mjs` (out-of-stock parsing, vehicle and SKU matching,
the meta tags and the contact prefill).

## Adding a feature

Copy an existing file, keep the four H2 headings, name the real selectors and files,
and state the observable end state a customer would notice. If the seed data cannot
reach a precondition, record the failure under `Gotchas` and leave the journey strict.
Never weaken a journey so it passes.

## Related

- `.claude/skills/formal-fitment-cart/SKILL.md` proves the cart quantities and the
  variant binding across every vehicle and SKU, which a browser journey cannot.
- `assets/clickblades-tokens.css` is the only place a colour or font exists. A page
  that looks wrong is checked against that sheet before any style file is edited.
