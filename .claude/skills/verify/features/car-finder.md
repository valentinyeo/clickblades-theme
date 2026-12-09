# Car finder

A customer picks make, then model, then year, and sees the exact blade kit for their
car. The answer comes from `assets/cb-fitment-index.json`, compiled by
`scripts/build-catalog.mjs` from `data/clickblades-vehicles-au.csv`, so the picker and
the catalogue can never disagree.

## Sub-features

- Make list, from `listMakes` in `src/fitment.ts`, sorted.
- Model list for the chosen make, from `listModels`.
- Year list for the chosen make and model, newest first, from `listYears`.
- Result label for the chosen year, from `findVehicles`, written into `[data-cb-status]`.
- 2,505 fitments across 82 makes, with single-wiper vehicles kept as one front blade.

## How to get to it (user POV)

1. Land on the home page and read the hero: `h1.cb-title` says "Blades that click into
   place" and the primary button `.cb-btn--primary` reads "Find my blades".
2. The button links to whatever `section.settings.cta_link` holds in
   `templates/index.json`; with no link it falls back to the all-products collection.
3. The picker itself renders from a section that outputs `[data-cb-fitment]` with
   `[data-cb-make]`, `[data-cb-model]`, `[data-cb-year]` and `[data-cb-status]`.
   No section in this theme does that yet, so today the customer reaches the hero
   button and the collection, not the picker.

## Driving it with Node + curl

```bash
# The hero the customer lands on: heading, eyebrow, primary button.
curl -sL "https://click-blades-v0qnjz9h.myshopify.com/" \
  | grep -o 'data-cb-section="hero"\|cb-btn--primary\|Blades that click into place'

# The picker hooks: expect zero matches until a section renders the form.
curl -sL "https://click-blades-v0qnjz9h.myshopify.com/" | grep -c 'data-cb-fitment'

# The lookup the picker will call, on the shipped index.
node --experimental-strip-types -e "
import('./src/fitment.ts').then(async (f) => {
  const index = JSON.parse(require('node:fs').readFileSync('assets/cb-fitment-index.json'));
  const makes = f.listMakes(index);
  const models = f.listModels(index, 'Toyota');
  const years = f.listYears(index, 'Toyota', 'Hilux');
  const found = f.findVehicles(index, { make: 'Toyota', model: 'Hilux', year: years[0] });
  console.log(makes.length, models.includes('Hilux'), years.length, found[0].label);
})"
```

Observable end state: `82 true <year count> 2026-2028 Toyota Hilux ...` style output,
where the found label names the exact car the customer selected, and every result
carries a non-empty `front.driver.sku`.

## Gotchas

- The picker is unmounted, not broken. `src/index.ts` returns early when no
  `[data-cb-fitment]` element exists, so `window.ClickBlades` exists on the preview
  page while no form does. A proof that clicks a picker does not exist yet.
- `listYears` expands `yearFrom` to `yearTo`, so a 2015-2026 fitment answers 2015,
  2016 and so on. A year with no fitment returns an empty list, never a guess.
- Two vehicles may share a make and model (Nissan Pulsar N14 hatch, 2 door and 4 door).
  Never assert by make and model alone; assert the returned `id` and `label`.
- `indexProblems` in `src/fitment.ts` is the guard behind the picker: run
  `node scripts/build-catalog.mjs` before blaming a lookup, because a broken index
  fails there first.
