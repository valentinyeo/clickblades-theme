# Kit cart

A customer adds the blades for their car to a real Shopify cart. The payload comes from
`buildCartAdd` in `src/cart.ts`, ships in `assets/cb-app.js`, and is posted to
`/cart/add.js` by `src/index.ts`. Three properties ride on every line so the picker and
the packing bench can see which car and which adaptor the blade belongs to.

The customer meets the cart on the live car page (`live-car-page.md`), where the kit
chooser in `sections/cb-product.liquid` is hydrated by `src/product-page.ts`.

## Sub-features

- Front-only kit: one line per front blade, driver first, passenger second.
- Front and rear kit: the same front lines plus one rear line when the car has one.
- Rear-only kit: one rear line from `buildRearAdd`, whenever the 174 blade SKUs are
  bound to numeric Shopify variant ids.
- Equal-size front pair: two lines with the same variant id, positions `Driver` and
  `Passenger`, never one line with quantity 2.
- Kit chooser: one option per kit the car has, priced in AUD, never greyed out. A
  shopper can select Rear Only to read its price, blade length and warehouse pick slip
  before any Shopify Rear Only variant exists.
- Adaptor notice: a staff-check adaptor still adds the line and adds a note the
  customer reads, instead of failing the order.
- Rear not mapped: a car with no rear fitment gets a note, not an error.
- Unbound variant refusal: a SKU with no numeric Shopify variant id stops the cart.

## How to get to it (user POV)

1. The customer picks a car (see `car-finder.md`), lands on the live car page, chooses
   Front Only, Front + Rear or Rear Only in `[data-cb-kit-select]`, and presses
   `[data-cb-add]`.
2. The theme posts the built payload to `/cart/add.js`. A refusal prints in
   `[data-cb-status]` and the header count stays put.
3. Shopify accepts the lines and the header count at `[data-cb-cart-count]` in
   `sections/cb-header.liquid` refreshes from `/cart.js`.
4. The cart page, rendered by `sections/cb-main.liquid` through `templates/cart.json`,
   lists each line with its `Fits Vehicle`, `Position` and `Adaptor` properties and a
   checkout button named `checkout`.

## Driving it with Node + curl

```bash
# The payload the browser would post, on the shipped index. Today every SKU is
# unbound, so the correct answer is the refusal code.
node --experimental-strip-types -e "
import('./src/cart.ts').then((cart) => {
  const index = JSON.parse(require('node:fs').readFileSync('assets/cb-fitment-index.json'));
  const vehicle = index.vehicles[0];
  try { console.log(JSON.stringify(cart.buildCartAdd(index, vehicle, { includeRear: true }))); }
  catch (error) { console.log(error.code); }
})"

# Bind synthetic ids in memory, then walk one real car end to end, all three kits.
node --experimental-strip-types -e "
import('./src/cart.ts').then((cart) => {
  const index = JSON.parse(require('node:fs').readFileSync('assets/cb-fitment-index.json'));
  const skuCatalog = Object.fromEntries(Object.entries(index.skuCatalog).map(([sku, entry], i) => [sku, { ...entry, variantId: 500000 + i }]));
  const bound = { ...index, skuCatalog };
  const vehicle = index.vehicles.find((entry) => entry.front.kind === 'pair' && entry.rear !== null);
  console.log(JSON.stringify(cart.buildCartAdd(bound, vehicle, { includeRear: true })));
  console.log(JSON.stringify(cart.buildRearAdd(bound, vehicle)));
})"

# The cart count hook the customer sees move.
curl -sL "https://click-blades-v0qnjz9h.myshopify.com/" | grep -o 'data-cb-cart-count'
```

Observable end state: `items` with `id`, `quantity: 1`, and the three properties
`Fits Vehicle`, `Position`, `Adaptor`; a `subtotalAud` equal to the sum of the blade
prices; and no line with a zero or missing variant id.

## Gotchas

- Every SKU in `data/clickblades-skus.csv` still carries the `0000000000000` sentinel,
  so the shipped index has `variantId: null` on all 174 SKUs and every real cart add is
  refused with `unbound-variant`. That is rule 6 of `CLAUDE.md` working, not a defect.
  Bind ids in memory to walk the happy path; never soften the guard to make a test pass.
- An equal-size pair must stay two lines. Collapsing it into `quantity: 2` loses the
  position property and the packing bench cannot tell which blade is which.
- Rear Only is selectable on every car with a rear wiper, and no imported kit product
  has a Shopify Rear Only variant yet, so pressing Add to cart with Rear Only selected
  is refused. The refusal is correct rule 6 behaviour; binding the blade SKUs is what
  makes `buildRearAdd` post.
- A rear adaptor used on the front throws `unknown-adaptor`; `adaptorKeyFor` keys
  adaptors by position, so `frame` exists once at the front and once at the rear.
- `subtotalAud` is rounded to cents. Compare with a tolerance, not with `===` on floats.
- The header count only updates after Shopify accepts the add. A refusal leaves the
  count alone, which is the correct visible behaviour.
