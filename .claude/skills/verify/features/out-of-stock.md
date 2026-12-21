# Out of stock cars and kits

Matt can mark a vehicle or a blade size out of stock from Theme Settings, or let
Shopify's own product availability do it. A shopper sees a clear out-of-stock
message and a Notify Me link instead of an Add to cart button that cannot work.

`src/stock.ts` owns parsing and matching. `layout/theme.liquid` publishes the three
meta tags, `sections/cb-product.liquid` carries the badge and panel, and
`src/product-page.ts`, `src/finder.ts` and `src/header-search.ts` drive the page and
search rows.

## Sub-features

- Theme Settings `Stock & Availability` in `config/settings_schema.json`:
  `out_of_stock_cars` (one car name, make and model, or fitment ID per line),
  `out_of_stock_skus` (a blade SKU code or `front:22` / `rear:12`) and
  `out_of_stock_note` (optional custom message). None of the three sets a blank
  default, because Shopify rejects that.
- Meta tags published in `layout/theme.liquid`: `cb-oos-cars`, `cb-oos-skus` and
  `cb-oos-note`. Newlines become `|` so each value stays on one line; commas and
  pipes split entries and lines starting with `#` are dropped.
- Product page state: `[data-cb-stock-badge]`, `[data-cb-oos-panel]`,
  `[data-cb-oos-note]` and `[data-cb-oos-notify]` in `sections/cb-product.liquid`.
  When the selected kit is out of stock, Add to cart `[data-cb-add]` is disabled,
  reads `Out of stock`, carries `data-cb-oos="true"` and shows a not-allowed cursor.
- Notify Me flow: `[data-cb-oos-notify]` opens
  `/search?contact=1&vehicle=<label>&reason=out-of-stock`, with `&style=spray`
  appended when the spray style is active. `src/contact.ts` prefills the contact
  body with `Please notify me when wiper blades for <vehicle> are back in stock.`
- Finder and header search rows: a car that matches a manual car rule shows the
  `.cb-badge--oos` pill reading `Out of stock`.
- Shopify availability: `available: false`, an `out-of-stock` tag or the selected
  variant `available: false` also blocks the kit. A manual car rule wins over
  Shopify availability, which wins over a manual SKU rule.

## How to get to it (user POV)

1. In Theme Settings open `Stock & Availability` and add a car or SKU line, for
   example `Toyota Hilux 2015-2026 Ute` or `rear:12`, then save.
2. Open that car page at `/search?car=<id>`. The vehicle card shows `Out of stock`,
   the panel prints the configured note or the default message, and Add to cart is
   disabled and reads `Out of stock`.
3. Press `Notify me when back in stock`. The contact form opens with the vehicle
   field prefilled and the message ready to send.
4. Return to the home page and pick the same car in the finder or header search.
   Its row carries the `Out of stock` pill before the shopper opens the page.

## Driving it with Node + curl

```bash
# The rules, matching and meta tag parsing.
node --test tests/stock.test.mjs

# The meta tags the layout publishes on the store.
curl -sL 'https://click-blades-v0qnjz9h.myshopify.com/' \
  | grep -o 'meta name="cb-oos-[a-z]*"'

# One car rule and one SKU rule, checked against a real fitment identity.
node --experimental-strip-types -e "
import('./src/stock.ts').then((stock) => {
  const config = stock.parseStockConfig({ cars: 'Toyota Hilux 2015-2026 Ute', skus: 'rear:12', note: 'Back in two weeks.' });
  const car = { id: 'toyota-hilux-2015-2026-ute', label: 'Toyota Hilux 2015-2026 Ute', make: 'Toyota', model: 'Hilux' };
  console.log(stock.isVehicleOutOfStock(car, config), config.skus);
})"
```

Observable end state: `tests/stock.test.mjs` passes, the live HTML carries all three
`cb-oos-*` meta tags, and a car page for a marked vehicle shows the badge, the note,
the disabled button and the Notify Me link carrying `reason=out-of-stock`.

## Gotchas

- Car rules match whole words in order against the full label or make and model, so
  `Mazda 3` marks the Mazda 3 and never the Mazda 323. Accents fold, so `Citroen C3`
  matches `Citroën C3`. A full fitment ID matches case-insensitively.
- A SKU rule blocks every kit that carries that blade SKU. A `front:22` or `rear:12`
  rule matches blade role and size in inches, so a rear rule blocks Front + Rear and
  Rear Only while Front Only stays available.
- On a live car page with no imported Shopify product, availability is `null` and must
  never be read as out of stock. Only an explicit `false`, an `out-of-stock` tag or a
  selected unavailable variant blocks the kit.
- `out_of_stock_cars`, `out_of_stock_skus` and `out_of_stock_note` must keep no
  `default` key in `config/settings_schema.json`; Shopify rejects blank defaults on
  those settings.
- A product marked unavailable after the page loads is caught again at cart add: the
  product page refuses the add and flips the kit to the out-of-stock state.
