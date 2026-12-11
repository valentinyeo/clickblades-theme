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

- Two-column desktop layout: column one is the visual column in
  `snippets/cb-car-preview-stage.liquid` (blade stage, kit pill, proportional blade
  drawing, kit-preview and installation-video thumbnails), column two is
  `.cb-product__buy` in `sections/cb-product.liquid` (fits-your-vehicle card, H1, AUD
  price, kit chooser, Add to cart, blade and adaptor box, pick slip preview).
- Blade stage drawn to the real blade length per position, with the kit pill reading
  `Front only kit`, `Front + rear kit` or `Rear only kit` as the chooser changes.
- The blade drawing shows a rear row only when the car has a rear wiper. A front-only
  car hides `[data-cb-diagram-row="rear"]` and shrinks the `viewBox` to
  `0 0 300 105`, so no empty "Rear" label floats under the front blades. A car with a
  rear wiper shows the row again and sets `viewBox="0 0 300 150"`.
- Related models band: `[data-cb-related-heading]` reads `More <Make> models` and
  `[data-cb-related]` lists that make's other models.
- Install video modal: `[data-cb-video-open]` opens `[data-cb-video-modal]`, a native
  `dialog` that closes on its button, the backdrop and Escape. The close button is
  `[data-cb-video-close]`, and the three steps land in `[data-cb-fitting-steps]`.
  `src/product-page.ts` only wires it when `dialog.showModal` exists, so a browser
  without it leaves the tile inert instead of throwing.
- FAQ band in `snippets/cb-product-faq.liquid`, which replaces the generic
  `sections/cb-faq.liquid` band while a car page is open, so one FAQ renders once.
- Car thumbnail and photo: `src/car-images.ts` asks the CarImages API for a front
  three-quarter photo and falls back to an inline token-coloured silhouette. The photo on
  the Fits Your Vehicle card is the eager one (`loading="eager"`, `fetchpriority="high"`),
  because it sits above the fold on a 390px phone; the header dropdown and the step 3
  generation list keep `loading="lazy"`. With no `settings.car_images_api_key` the meta
  tag is empty and no photo is requested, so a check on `.cb-car-thumb img` has to read
  `meta[name="cb-car-images-key"]` first or it will fail against a silhouette that is
  working exactly as designed.
- Sizes and SKUs table and the warehouse pick slip: both render a `.cb-sizes` table
  inside `.cb-sizes__scroll`. On a phone that box scrolls sideways (`overflow-x: auto`,
  `-webkit-overflow-scrolling: touch`, `max-width: 100%`) and its cells stay
  `white-space: nowrap`, so a header such as `Position` or a name such as `Passenger`
  never breaks mid-word. The box itself stays inside the screen; only its contents
  scroll.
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

- A car page with no Shopify product behind it cannot add to cart. That is rule 6: the
  page refuses in plain words instead of posting a fake variant id.
- Rear Only has no Shopify variant on any imported kit product today. It stays
  selectable for the preview, and an add is still refused at the cart line, never by
  greying the option out.
- `?car=` is matched against the fitment id in the index, not the handle. A handle
  resolves through the product payload instead. One real id is `geely-ex2-2026-2028`;
  every id is `make-model-yearFrom-yearTo` plus a series suffix when two trims share it.
- The related models list is hidden until `renderRelated` finds a sibling model, so a
  make with one model shows a heading and no links.
- The FAQ band for a car page has no `id="faqs"`. The generic band in
  `sections/cb-faq.liquid` owns that anchor, and both bands exist in the DOM of
  `templates/search.json`.
