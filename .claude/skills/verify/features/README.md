# Click Blades feature map

One file per customer-facing feature, written from the customer's side. Each file has
the same four sections: `Sub-features`, `How to get to it (user POV)`,
`Driving it with Node + curl`, and `Gotchas`.

The map exists so a proof never drives only the convenient entry point. When a feature
gains a surface, add it to the feature's file, not to a new skill.

| Feature | Surface | File |
| --- | --- | --- |
| Car finder | make, model and year picker over the fitment index | `car-finder.md` |
| Kit cart | the blade lines and adaptor note a kit adds to the Shopify cart | `kit-cart.md` |
| Theme preview | pushing a branch to preview theme `#189884399866` and reading it back | `theme-preview.md` |

Harness for all three: `curl` against `https://click-blades-v0qnjz9h.myshopify.com/`
plus plain `node` against the same TypeScript the browser runs. The preflight is
`.claude/skills/verify/scripts/doctor.mjs`.

## Adding a feature

Copy an existing file, keep the four H2 headings, name the real selectors and files,
and state the observable end state a customer would notice. If the seed data cannot
reach a precondition, record the failure under `Gotchas` and leave the journey strict.
Never weaken a journey so it passes.

## Related

- `.claude/skills/formal-fitment-cart/SKILL.md` proves the cart quantities and the
  variant binding across every vehicle and SKU, which a browser journey cannot.
