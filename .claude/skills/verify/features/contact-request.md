# Exact-fit contact request

A shopper whose car is not open for online ordering asks our team for the exact
kit. The form arrives with the car already filled in, and it works before the
contact page exists in the Shopify admin.

`sections/cb-contact.liquid` is the real `{% form 'contact' %}`. It renders on
`templates/page.contact.json` and, hidden, on `templates/search.json`.
`src/contact.ts` reads the query string, unlocks the hidden host and fills the
vehicle and blade style.

## Sub-features

- Contact page: `/pages/contact` with the form visible, no JavaScript needed.
- Search fallback: `/search?contact=1&vehicle=<car>` shows the same form by
  unhiding `[data-cb-contact-host]` and hiding `[data-cb-search-section]`, so a
  request link never lands on a 404 while the page is missing.
- Vehicle prefill: `?vehicle=` fills `[data-cb-contact-vehicle]`.
- Blade style: `?style=spray` selects `Spray Wiper` in `[data-cb-contact-style]`
  and rewrites `[data-cb-contact-style-note]` to the spray sentence.
- The car page request link stays `/pages/contact?vehicle=<car>` (the exact path
  `tests/storefront.test.mjs` pins), and the spray callout appends `&style=spray`.
- Submission goes through Shopify's own contact form, so a real email lands in
  the store's contact address and the page prints the posted message.

## How to get to it (user POV)

1. On a car page with no bound blades, press `Request exact-fit order`, or press
   `Request a spray fit` in the spray callout.
2. The contact page opens with the car already in the Vehicle field, and the
   blade style already on `Spray Wiper` when the link said so.
3. Fill name, email and message, press the yellow `Send my request`, and the page
   returns `Thanks. Your request is in and our team replies within one business
   day.`
4. With no contact page published yet, `/search?contact=1&vehicle=<car>` shows the
   same form instead of a 404.

## Driving it with Node + curl

```bash
# What the form prefills from a request link.
node --experimental-strip-types -e "
import('./src/contact.ts').then((m) => {
  console.log(m.readContactPrefill('?contact=1&vehicle=Toyota%20Hilux&style=spray'));
})"

# The request link the finder builds for a car with no kit product page.
node --experimental-strip-types -e "
Promise.all([import('./src/kit.ts'), import('./src/codec.ts'), import('node:fs')]).then(([kit, codec, fs]) => {
  const index = codec.decodeIndex(JSON.parse(fs.readFileSync('assets/cb-fitment-index.json')));
  const vehicle = index.vehicles.find((entry) => !index.kitProductVehicleIds.includes(entry.id));
  console.log(kit.kitCall(index, kit.buildKitView(index, vehicle)).href);
})"

curl -sL 'https://click-blades-v0qnjz9h.myshopify.com/search?contact=1&vehicle=Toyota%20Hilux' | grep -o 'data-cb-contact-host'
curl -sL 'https://click-blades-v0qnjz9h.myshopify.com/search?contact=1&vehicle=Toyota%20Hilux' | grep -o 'name="contact\[vehicle\]"'
```

Observable end state: `{ requested: true, vehicle: 'Toyota Hilux', style: 'spray' }`
from the helper, and a rendered form with the Vehicle field carrying the car.

## Gotchas

- The hidden host is decided by `template.name`. On any template other than
  `page` the form starts `hidden` and only `?contact=1` reveals it, so the search
  page never shows a stray request form.
- `mountContact` runs before the fitment index loads, so the form works even when
  the index fetch fails.
- The vehicle input is a plain `contact[vehicle]` field, not a form helper value.
  Shopify echoes `form.name`, `form.email` and `form.body` after a failed post
  only; the vehicle field is refilled from the URL each visit.
- Creating `/pages/contact` in the admin with the `page.contact` template is what
  makes the pretty URL work. Until then the `?contact=1` fallback is the page.
- Do not weaken the `/pages/contact?vehicle=` href in `src/kit.ts` to make either
  surface pass. `tests/storefront.test.mjs` pins it, and a test change there is a
  behaviour change.
