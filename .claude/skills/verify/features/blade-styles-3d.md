# Blade styles and the 3D blade viewer

A shopper can now choose between the standard beam blade and Matt's spray wiper,
and can turn a blade around in 3D before buying. Both surfaces exist on the home
page and on every car page.

`src/kit.ts` owns the blade style labels, the stage pill text, the pick slip
line and the `<size>-WET` front SKU and AUD price resolution. `src/blade-3d.ts`
owns the viewer: it reads three optional `.glb` URLs from meta tags the layout
publishes, mounts Google `<model-viewer>` when a URL is set, and draws a
drag-to-rotate CSS 3D blade when none is. `src/product-page.ts` wires the
toggle, the callout, the sizes table, the specs, the chooser, the pick slip,
the headline price and the 3D choice.

## Sub-features

- Blade style toggle: two pills, `Standard Beam` and `Spray Wiper · Integrated
  Jets`, in `snippets/cb-blade-style.liquid` above the kit chooser. The chosen
  pill is `aria-pressed="true"` and carries `cb-bladerow__pill--active`.
- Spray callout: picking Spray Wiper unhides `[data-cb-spray-callout]`, which
  explains the integrated washer jets and links to the prefilled contact form
  with `style=spray`.
- Stage pill: reads `Spray Wiper · front only kit` once spray is picked, and the
  kit suffix still follows the chooser.
- Spray SKUs and prices: picking Spray Wiper resolves each front blade up to
  28 in to its `<size>-WET` SKU at `$49.50` each (`$99.00` front pair, `$119.00`
  front and rear with a `$20.00` rear blade). Over-28 in fronts and rear blades
  keep their standard SKUs.
- Pick slip: gains `Blade style: Spray Wiper` or `Blade style: Standard Beam`
  and lists the resolved SKUs and kit subtotal.
- Spray media slot: the fitting modal carries `[data-cb-spray-media]`, Matt's
  photo and video placeholder, shown only for a spray kit.
- Blade types card: the home page `cb-blade-types` section shows four designs,
  including Spray Wiper with the integrated washer.
- 3D viewer, home page: `sections/cb-3d-showcase.liquid` with three tabs
  (`standard`, `spray`, `rear`) and one host, `[data-cb-blade-3d]`.
- 3D viewer, car page: a third tile, `3D Blade View`, in the blade stage swaps
  the drawing for `[data-cb-blade-3d-panel]` and back to `Kit preview`.
- Real model: with a `.glb` URL published under `3D Wiper Models`, the host
  holds a `<model-viewer src=... camera-controls auto-rotate shadow-intensity="1">`
  and the component script is injected once, lazily.
- Drawn model: with no `.glb`, the host holds the CSS 3D blade, rotatable by
  pointer drag and the arrow keys, with the note `Interactive 3D preview ·
  Upload .glb CAD model in Theme Settings`.

## How to get to it (user POV)

1. Open the home page and scroll to `Interactive 3D Blade Explorer` below the
   blade types. Press `Spray Wiper`, then drag the blade sideways; the jets and
   the `Built-in wash jet` pin stay on the blade.
2. Open a car page, press `3D Blade View` beside `Kit preview`, and drag the
   blade. Press `Kit preview` to return to the length drawing.
3. In the buy box press `Spray Wiper · Integrated Jets`. The callout appears,
   the stage pill reads `SPRAY WIPER · FRONT ONLY KIT`, the pick slip below the
   specs reads `Blade style: Spray Wiper`, and the Installation Video modal
   shows the spray photo slot.
4. Press `Add to cart` on a spray kit: the display switches to the real
   `<size>-WET` SKUs and prices, and the cart refusal is unchanged while the
   blade SKUs are unbound. The blade style never fabricates a variant id.

## Driving it with Node + curl

```bash
# What the viewer loads for each choice, on the shipped theme (no .glb yet).
node --experimental-strip-types -e "
import('./src/blade-3d.ts').then((m) => {
  const urls = m.parseBlade3dUrls((name) => name === 'cb-blade-3d-spray' ? 'https://cdn.example/spray.glb' : null);
  console.log(m.selectBlade3dUrl(urls, { style: 'spray', kitKey: 'front' }));
  console.log(m.selectBlade3dUrl(urls, { style: 'standard', kitKey: 'rear' }));
})"

# The stage pill and the pick slip line for a spray front kit.
node --experimental-strip-types -e "
import('./src/kit.ts').then((m) => {
  console.log(m.kitPillText('front', 'spray'));
  console.log(m.pickSlipStyleLine('spray'));
})"

# The three meta tags the layout publishes, and the hooks the bundle drives.
curl -sL 'https://click-blades-v0qnjz9h.myshopify.com/' | grep -o 'cb-blade-3d-[a-z]*'
curl -sL 'https://click-blades-v0qnjz9h.myshopify.com/' | grep -o 'data-cb-blade-3d-tab="[a-z]*"'
```

Observable end state: `Spray Wiper · front only kit`, `Blade style: Spray Wiper`,
and, until a `.glb` is uploaded, the drawn blade with its note. A published
`.glb` replaces the drawn blade with `<model-viewer>` on both surfaces.

## Gotchas

- A `.glb` URL setting must never carry a blank `"default": ""`. Shopify rejects
  the settings schema, so the three settings in `config/settings_schema.json`
  have no `default` key at all.
- The spray selection resolves `<size>-WET` SKUs and AUD prices for the sizes
  Matt stocks (12 in to 28 in) and leaves rare over-28 in fronts and rears on
  their standard SKUs. Every WET SKU is still unbound until Shopify products
  exist, so an unbound cart add still throws `unbound-variant`. Do not "fix"
  that by inventing a variant id.
- The viewer's fallback needs no network. Only a configured `.glb` loads the
  `<model-viewer>` module from unpkg, so the drawn blade works on a blocked CDN.
- The scene uses `touch-action: pan-y` with a single `activePointerId` guard in
  `src/blade-3d.ts` so shoppers can scroll vertically past the 3D stage on phones, and
  `prefers-reduced-motion` removes the rotation transition and skips `auto-rotate`.
- The home page tabs are buttons with `role="tab"` and `aria-selected`; the
  bundle flips `aria-selected` and `cb-tabs__tab--active` together.
