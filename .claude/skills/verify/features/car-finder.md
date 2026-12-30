# Car finder

A customer picks make, then model, then year, or types a car into the header search,
and sees the exact blade kit for their car. The answer comes from
`assets/cb-fitment-index.json`, compiled by `scripts/build-catalog.mjs` from
`data/clickblades-vehicles-au.csv`, so the picker, the header search and the catalogue
can never disagree.

## Sub-features

- Make list, from `listMakes` in `src/fitment.ts`, sorted, inside `[data-cb-make]`.
- Model list for the chosen make, from `listModels`, inside `[data-cb-model]`.
- Year list for the chosen make and model, newest first, from `listYears`, inside
  `[data-cb-year]`.
- Step 3 visual picker: `[data-cb-year-visual]` lists each generation with a car
  thumbnail from `src/car-images.ts`, newest first. Every row is a real
  `<a class="cb-generation" href="/search?car=<id>">`, so one click opens that exact
  car page and a middle-click opens it in a new tab.
- Popular chips (Toyota Hilux, Ford Ranger, BYD Atto 3 and friends) in
  `sections/cb-hero.liquid`, each carrying `data-cb-make` and `data-cb-model`, which
  `src/finder.ts` reads as `dataset['cbMake']` and `dataset['cbModel']`.
- Header search on every page, behind the `[data-cb-header-search-toggle]` icon: the
  row `[data-cb-header-search-panel]` starts hidden, the icon shows it and focuses
  `[data-cb-header-input]`, and the close button or Escape hides it again. The
  `[data-cb-header-results]` dropdown is matched by `matchVehicles` in
  `src/header-search.ts`, capped at 8 rows, navigating to the live car page.
- Live search on the Shop by Make page: `[data-cb-search]` with suggestions in
  `[data-cb-suggestions]`. The home hero carries no search box of its own.
- Phone first screen: no eyebrow, lede or proof list, one original Click Blades headline, one proof line, the
  three dropdowns with their labels visually hidden, `Find My Blades`, then the
  guarantee line, all over the `.cb-hero__bg` photo with `[data-cb-trust-strip]` under
  the hero. Make, model, year and the button all end above 660px on 390x844.
- 2,505 fitments across 82 makes, with single-wiper vehicles kept as one front blade.

## How to get to it (user POV)

1. Land on the home page. `sections/cb-hero.liquid` renders the hero and the finder card
   at `#find-your-car`, so the picker is on the page, not behind a link.
2. Pick a make and a model. The step 3 list appears under the dropdowns, and picking a
   row, picking a year that fits one generation, or pressing `Find My Blades` opens that
   car page at `/search?car=<id>`.
3. Or press a popular chip: it fills the make and the model and scrolls to the same
   generation list, with no redirect, so the shopper confirms the exact trim first.
4. Or tap the search icon in the header, type `Toyota Hilux 2019` into the box it opens, open the dropdown and press a
   row. That goes to `/search?car=<id>`, the live car page.

## Driving it with Node + curl

```bash
# The hero and the picker hooks the customer lands on.
curl -sL "https://click-blades-v0qnjz9h.myshopify.com/" \
  | grep -o 'data-cb-finder\|data-cb-make\|data-cb-header-search\|data-cb-chip' | sort | uniq -c

# The lookup the picker performs, on the shipped index.
node --experimental-strip-types -e "
import('./src/fitment.ts').then((f) => {
  const index = JSON.parse(require('node:fs').readFileSync('assets/cb-fitment-index.json'));
  const years = f.listYears(index, 'Toyota', 'Hilux');
  const found = f.findVehicles(index, { make: 'Toyota', model: 'Hilux', year: years[0] });
  console.log(f.listMakes(index).length, years.length, found[0].label);
})"

# The header search matches what a customer typed.
node --experimental-strip-types -e "
import('./src/header-search.ts').then((h) => {
  const index = JSON.parse(require('node:fs').readFileSync('assets/cb-fitment-index.json'));
  console.log(h.matchVehicles(index, 'Toyota Hilux').map((v) => v.label).join(' | '));
})"
```

Observable end state: the hero HTML carries the finder and header-search hooks, the
lookup prints a real make count, year count and the exact car label, and the header
search prints Hilux generations newest first with none of another model. On the live
store, `gh workflow run verify-live.yml` drives all three steps on both viewports: it
picks Toyota, then Hilux, waits for `[data-cb-year-visual]`, checks that every row is an
`<a href="/search?car=...">`, presses the 2015-2026 Ute row and lands on that car page
with no `[data-cb-result]` anywhere. It also presses the Ford Ranger chip, reads the two
dropdown values back, and proves the year picker and the submit button each open a car
page when they name exactly one.

## Gotchas

- The public store URL answers with `/password`, so a `curl` against it proves only the
  password page. Use the 1-click admin preview link from `npm run push`, or the
  GitHub-hosted Playwright run, for anything a customer would see.
- `listYears` expands `yearFrom` to `yearTo`, so a 2015-2026 fitment answers 2015,
  2016 and so on. A year with no fitment returns an empty list, never a guess.
- Two vehicles may share a make and model (Nissan Pulsar N14 hatch, 2 door and 4 door).
  Never assert by make and model alone; assert the returned `id` and `label`.
- A chip whose `data-cb-make` or `data-cb-model` is missing silently selects nothing.
  The attribute names are `data-cb-make` and `data-cb-model`, never `data-make`.
- `matchVehicles` needs at least two characters and treats a 4-digit word as a model
  year, not as text. A search for `Hilux 1975` is correctly empty.
- The step 3 list is empty in the served HTML. `src/finder.ts` fills it only after a
  make and a model are chosen, so any browser check on `[data-cb-year-visual]` has to
  set both dropdowns first and wait for the rows to appear.
- A generation row is an `<a data-cb-generation="<id>" href="/search?car=<id>">`, not an
  `<option>` and not a button. Its click is a real navigation, so the URL leaving `/` is
  what proves the pick landed. There is no `[data-cb-result]` panel to fill.
- The finder opens the car page for exactly one match and lists the generations when
  more fit. `finderChoice` in `src/finder.ts` is that decision, and Ford Ranger 2022
  (four bodies) is the case that must never open a random trim.
- `indexProblems` in `src/fitment.ts` is the guard behind the picker: run
  `node scripts/build-catalog.mjs` before blaming a lookup, because a broken index
  fails there first.
