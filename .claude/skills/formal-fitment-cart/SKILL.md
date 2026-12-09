---
name: formal-fitment-cart
description: Exhaustively prove the Click Blades fitment index and cart builder hold three invariants across all 2,505 Australian vehicle fitments and all 174 blade SKUs. No cart line ever points at an unbound Shopify variant, every vehicle produces the exact physical blade quantities, and every referenced SKU and top-50 launch row matches the shipped data. Use before shipping any change to fitment data, blade SKUs, the cart builder or the data compiler.
---

# Formal fitment-cart verification

Two mistakes cost the shop real money: a cart line pointing at a Shopify variant that
does not exist, and a line shipping the wrong number of blades. This skill proves
neither can reach checkout, for every vehicle we sell, not a sample.

The verifier is a plain Node script with no network, no build and no third-party
modules. It imports the same TypeScript the browser runs, then walks the whole index.

## Invariants

1. **No unbound variant checkout.** While every blade in the index has no Shopify
   variant id, `buildCartAdd` in `src/cart.ts` must refuse every vehicle and both kit
   options with the error code `unbound-variant`. Zero escapes across all 2,505
   vehicles. A fallback id here would put the wrong blade in a real cart.
2. **Exact physical blade quantities.** With a unique numeric variant id on each of
   the 174 SKUs, every vehicle must build one line per physical front blade (2 for a
   dual-wiper car, 1 for a single-wiper ute), merge onto a single variant id when the
   driver and passenger blade is the same SKU, and add exactly one rear blade when the
   car has one. No line may carry a zero or non-integer quantity, and the blade
   subtotal must equal the sum of the blades that ship.
3. **Referential integrity and the exact top-50 fit.** Every blade SKU a vehicle
   references exists in the 174-SKU table with the right front or rear role, every
   SKU code is unique and priced, the blade import CSV and the index describe the same
   174 SKUs, and all 88 rows of the top-50 launch CSV match their vehicle's exact
   blades, adaptors, sizes and year range.

## Covered code and data

- `src/cart.ts`: the guard and the cart payload builder under test.
- `src/fitment.ts`: `indexProblems` and `adaptorKeyFor`, the index integrity rules.
- `scripts/build-catalog.mjs`: the compiler that generates the index from `data/`.
- `assets/cb-fitment-index.json`: the shipped index, 2,505 vehicles and 174 SKUs.
- `docs/clickblades-top50-cars.csv`: the 50 launch cars, 88 product rows.
- `docs/clickblades-shopify-skus.csv`: the 174-row blade import.

The data and code above were last synced by commit `aee6fd3`.

## Run

From the repo root:

```
node --experimental-strip-types .claude/skills/formal-fitment-cart/scripts/verify-invariants.mjs
node --experimental-strip-types .claude/skills/formal-fitment-cart/scripts/verify-invariants.mjs --self-test
```

The first run prints one `OK` or `FAIL` line per invariant and exits non-zero on any
failure. The second also breaks a temp copy of the guard and the index and proves each
invariant goes red on a broken variant (an accepted variant 0, a dropped passenger
blade, a zero-quantity line, two SKUs on one id, a missing SKU reference, a repeated
SKU code, a wrong top-50 blade). It never writes to `src/`; the mutations live in a
temp dir that is deleted.

## Reading a failure

- A leaked line names a vehicle id and the option that escaped. Fix the guard in
  `src/cart.ts`, never the check.
- A quantity failure names the vehicle and the expected blade count. Fix the fitment
  data in `data/clickblades-vehicles-au.csv`, then run `npm run build:data` so the
  index is regenerated, never hand-edit the generated JSON.
- A reference or top-50 failure names the missing SKU or the mismatched field. Fix the
  source CSV, rebuild, and rerun this script before shipping.

A self-test failure whose message starts with `mutation anchor moved` means `src/cart.ts`
was edited and this script needs its mutation strings updated. Update the script; do
not delete the check.

## When to run

Run it before any PR that touches the cart builder, the fitment compiler, the blade
CSVs or the shipped index. Run it after `npm run build:data`. It takes a few seconds,
so there is no reason to skip it, and it is read-only, so it is safe on any host.
