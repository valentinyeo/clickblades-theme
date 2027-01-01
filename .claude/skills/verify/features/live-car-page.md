# Live car page

A shopper opens one car and sees one page built for that exact car: its blades drawn to
length, the kit chooser with real AUD prices, the warehouse pick slip, and the fitting
video. The page exists at `/search?car=<id>` for any of the 2,505 fitments, including
cars that have no Shopify product yet, and at `/products/<handle>` for the imported kit
products.

`templates/search.json` mounts the page as a hidden skeleton and
`src/product-page.ts` fills it from `assets/cb-fitment-index.json`. With JavaScript off
the skeleton still renders the vehicle, the price, the size table and the FAQ.

## Sub-features

- Two-column desktop layout and mobile above-the-fold order: on desktop (`>= 1025px`)
  column one is `.cb-product__visual` in `snippets/cb-car-preview-stage.liquid` (blade
  stage beside compact vertical side thumbnails) and column two is `.cb-product__buy` in
  `sections/cb-product.liquid` (vehicle card, H1, AUD price, blade style pills, kit
  chooser, Add to cart, blade and adaptor box, pick slip preview). At `<= 1024px`,
  `.cb-product__buy` uses `display: contents` so the single-column grid orders
  `.cb-product__intro` (vehicle card and H1) first, `.cb-product__visual` (stage beside
  76px vertical thumbnails) second, and `.cb-product__purchase` third.
- Blade stage drawn as proportional curved frameless beam wiper SVG paths
  (`[data-cb-diagram-beam]`, `[data-cb-diagram-edge]`, `[data-cb-diagram-clip]`) per
  position, with the kit pill reading `Front only kit`, `Front + rear kit` or
  `Rear only kit` as the chooser changes.
- The blade drawing shows a rear row only when the car has a rear wiper. A front-only
  car hides `[data-cb-diagram-row="rear"]` and shrinks the `viewBox` to
  `0 0 300 105`, so no empty "Rear" label floats under the front blades. A car with a
  rear wiper shows the row again and sets `viewBox="0 0 300 150"`.
- Studio photos replace that drawing row by row (`[data-cb-diagram-photo-row]`). The
  theme ships `cb-blade-standard.png`, `cb-blade-spray.png` and `cb-blade-rear.png`, and
  a Theme Settings upload overrides each one. A row with no photo URL draws the inline
  blade instead. The live run expects `cb-blade-rear.png` on the CX-5 Front + Rear kit,
  so a rear upload in Theme Settings fails that check until the check is updated.
- Sticky Add to cart on phones and tablets (`<= 1024px`): `[data-cb-sticky-atc]` shows the
  live price and kit once `[data-cb-add]` is above the screen, presses that same button,
  and hides behind the open cart. A refused add scrolls back to the reason.
- Reviews band (`[data-cb-product-reviews]`): a connected review app wins; until then the
  three cards, the band and the link beside the price all say "Sample".
- Adaptor clip photos (`[data-cb-clip-photos]`): all 13 studio clip photos (`Hook A1`,
  `Clip B1`–`B5`, `Clip B7`–`B9`, `Clip B12`, `Clip C`, `Clip E`, `Clip H`) map to
  `cb-clip-1.jpg`..`cb-clip-13.jpg` in `sections/cb-product.liquid`.
- Related models band (`[data-cb-related-band]`): `[data-cb-related-heading]` reads
  `More <Make> models` and `[data-cb-related]` lists that make's other models; when a
  make has no sibling models, the whole band hides.
- Install video modal: `[data-cb-video-open]` opens `[data-cb-video-modal]`, a native
  `dialog` with `allow-discrete` enter and exit transitions that closes on its button,
  the backdrop and Escape. The close button is `[data-cb-video-close]`, and the three
  steps land in `[data-cb-fitting-steps]`. `src/product-page.ts` only wires it when
  `dialog.showModal` exists, so a browser without it leaves the tile inert instead of
  throwing.
- Single FAQ band in `snippets/cb-product-faq.liquid`; `templates/search.json` omits
  the duplicate generic `cb-faq` section and `src/product-page.ts` hides any customizer
  `.cb-faq-section` while a car page is open.
- Car thumbnail and photo: `src/car-images.ts` asks the CarImages API for a front
  three-quarter photo and falls back to an inline token-coloured silhouette. The photo on
  the Fits Your Vehicle card is the eager one (`loading="eager"`, `fetchpriority="high"`),
  because it sits above the fold on a 390px phone; the header dropdown and the step 3
  generation list keep `loading="lazy"`. With no `settings.car_images_api_key` the meta
  tag is empty and no photo is requested, so a check on `.cb-car-thumb img` has to read
  `meta[name="cb-car-images-key"]` first or it will fail against a silhouette that is
  working exactly as designed.
- Sizes and SKUs table, cart table and the warehouse pick slip: all sit inside
  `.cb-sizes__scroll`, which scrolls sideways at every width (`overflow-x: auto`,
  `-webkit-overflow-scrolling: touch`, `overscroll-behavior-x: contain`,
  `max-width: 100%`) with `white-space: nowrap` cells, so long SKUs and headers never
  break mid-word or widen a card.
- An unknown `?car=` value keeps the generic search usable and prints a plain note in
  `[data-cb-car-preview-note]` instead of a blank page. That note and the search band
  it sits in come from `sections/cb-search.liquid`, which stays hidden while a car page
  is open.

## How to get to it (user POV)

1. Find a car (see `car-finder.md`) and press the row or the chip that matches it, or
   press `View Full Product Page` on a generation row.
2. The page opens at `/search?car=<id>`. The generic search form is hidden and the car
   page is shown, with the breadcrumb, the vehicle card and the exact price.
3. The kit chooser offers every kit the car has. Rear Only is selectable on the 1,221
   cars with a rear wiper, so its price, blade length and pick slip can be read before
   ordering.
4. The warehouse pick slip preview always lists the blades of the kit currently
   selected, so it can never disagree with the dropdown or the headline price.

## Driving it with Node + curl

```bash
# The skeleton Shopify serves for a car page, before any script runs.
CAR=geely-ex2-2026-2028
curl -sL "https://click-blades-v0qnjz9h.myshopify.com/search?car=$CAR" \
  | grep -o 'data-cb-car-preview-host\|data-cb-product\|cb-product__grid\|cb-product__visual\|data-cb-related-heading'

# The kit chooser and the pick slip agree, on a car with a rear wiper.
node --experimental-strip-types -e "
import('./src/kit.ts').then((kit) => {
  const index = JSON.parse(require('node:fs').readFileSync('assets/cb-fitment-index.json'));
  const vehicle = index.vehicles.find((v) => v.rear !== null);
  const view = kit.buildKitView(index, vehicle);
  console.log(view.vehicle.label, view.kits.map((k) => k.key + ':' + k.aud).join(' '), view.lines.length);
})"

# Two children of the grid, one wrapper for the visual column.
node --test tests/car-images-search.test.mjs
```

Observable end state: the served HTML carries `data-cb-product`, the grid inside one
container and a `data-cb-related-heading`; the front-only skeleton already hides the
rear row; the Node run prints the three kit keys with prices for a rear-wiper car; the
test run proves the grid has two columns and the pick slip starts on the kit the
dropdown starts on. On the live store, `gh workflow run verify-live.yml` proves the
same two cars at 390x844 and 1440x900, and on the Hilux it also proves the car photo
loads and the fitting guide opens and closes.

## Gotchas

- An SVG `g` ignores the HTML `hidden` attribute, so `src/product-page.ts` hides the
  rear row with the attribute, an inline `display: none` and the
  `[data-cb-diagram-row][hidden]` rule in `assets/cb-storefront.css`. A change that
  keeps only the attribute brings the stray "Rear" label back.
- The skeleton hides the rear row from `has_rear` in `sections/cb-product.liquid`. The
  live car page starts with no product, so `has_rear` is false and
  `renderDiagram` reveals the row for the car it resolves.
- The price (`[data-cb-price]`), the car photo host (`[data-cb-car-thumb]`) and the size
  chips (`[data-cb-stage-sizes]`) fill after the fitment index loads. Each holds its
  space from the first paint (`min-height: 1lh`, `aspect-ratio: 16 / 9`, a hidden chip
  row) so Add to cart does not move under a thumb. Two chip rows on a phone still grow
  the stage by one row.

- Photos inside `[data-cb-zoom]` (blade stage, vehicle card, navy banner, spray callout)
  open `dialog.cb-lightbox` from `assets/cb-zoom.js`. A silhouette or blade drawing has
  no photo, so it shows no zoom badge and opens nothing.
- A car page with no Shopify product behind it cannot add to cart. That is rule 6: the
  page refuses in plain words instead of posting a fake variant id.
- Rear Only has no Shopify variant on any imported kit product today. It stays
  selectable for the preview, and an add is still refused at the cart line, never by
  greying the option out.
- `?car=` is matched against the fitment id in the index, not the handle. A handle
  resolves through the product payload instead. One real id is `geely-ex2-2026-2028`;
  every id is `make-model-yearFrom-yearTo` plus a series suffix when two trims share it.
- The related models band (`[data-cb-related-band]`) hides completely when `renderRelated`
  finds no sibling models for a single-model make.
- The FAQ band for a car page has no `id="faqs"`. `templates/search.json` no longer
  includes a duplicate generic `cb-faq` section.
