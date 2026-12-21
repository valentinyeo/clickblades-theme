# Theme preview

The storefront a customer sees is a Shopify theme. Nothing runs locally: Liquid needs
the store, so verification reads a theme that has been pushed to the shared preview and
loaded through Shopify's preview URL. The published theme is the live shop and this
skill never touches it.

## Sub-features

- List the store's themes and confirm `#189884399866` is present and unpublished.
- Push the branch to `#189884399866` without publishing it, through `npm run push`, so
  the push always ends with the validated 1-click preview link. The push ignores
  `config/settings_data.json` by default, so it cannot overwrite the merchant's Theme
  Customizer settings; `--include-settings` is the only way to send that file.
- Open the 1-click preview at
  `https://click-blades-v0qnjz9h.myshopify.com/admin/themes/189884399866/preview`.
- Drive the pushed theme in Chromium at 390x844 and 1440x900 with
  `gh workflow run verify-live.yml -f preview_theme_id=189884399866`, which binds the
  browser context to that unpublished theme and saves six screenshots plus `report.txt`
  to the `verify-live-screenshots` artifact.
- Compare what the browser boots: `assets/cb-app.js` deferred, the token sheet
  `assets/clickblades-tokens.css` first, `assets/cb-storefront.css` second, Poppins once,
  and the header hooks in `sections/cb-header.liquid` on every template.
- The header is one row: the menu icon, the wordmark (hiding `.cb-header__mark` at
  `<= 390px` so two- and three-digit cart counts fit down to 375px), the search icon
  (`[data-cb-header-search-toggle]`) that opens the absolute zero-jump overlay
  (`[data-cb-header-search-panel]`) with results aligned to `.cb-header__search`, the
  cart count (`[data-cb-cart-count]`) and the cart drawer trigger
  (`[data-cb-drawer-open]`).
- Touch, press and motion craft: pressable controls scale on press (active stage thumb
  excluded), hover only styles a precise pointer (scoped away from active pills and
  tabs), focus rings use native `outline` instead of `box-shadow`, popovers grow in
  from their field while `.cb-header__searchpanel` drops vertically (`translateY(-6px)`),
  the fitting modal uses `allow-discrete` enter and exit transitions, the cart drawer
  slides on `--cb-ease-drawer` (fading opacity cleanly under `prefers-reduced-motion`
  and cancelling in-flight open/close timers on rapid toggles), `assets/clickblades-tokens.css`
  declares a metric-matched `Poppins Fallback` font face, and no phone field is under
  16px. The rules live in `assets/cb-storefront.css` and `tests/emil-craft.test.mjs`
  holds them.

## How to get to it (user POV)

1. A merchant opens the store admin and picks the preview theme.
2. The theme is our promotion candidate: it carries the header group, the hero section
   and the compiled storefront script.
3. A customer sees it only if the merchant publishes it, so the preview is the safe
   place to look before a release.

## Driving it from the repo

```bash
# 1. The theme is listed and unpublished.
shopify theme list --store click-blades-v0qnjz9h.myshopify.com

# 2. Push the branch to the preview theme only, and print the preview link.
npm run push -- --theme 189884399866

# 3. Drive the draft theme in Chromium at 390x844 and 1440x900, before publishing.
gh workflow run verify-live.yml -f preview_theme_id=189884399866
gh run download <run-id> --name verify-live-screenshots --dir .audit/verify-live

# 4. Read the preview server-rendered and check the hooks the layout guarantees.
curl -sL "https://click-blades-v0qnjz9h.myshopify.com/admin/themes/189884399866/preview" \
  | grep -o 'cb-app.js\|clickblades-tokens.css\|cb-storefront.css\|data-cb-cart-count\|data-cb-header-search\|id="MainContent"' | sort | uniq -c

# 5. Prove the page boots the same script the repo built.
curl -sL "https://click-blades-v0qnjz9h.myshopify.com/" | grep -o 'assets/cb-app.js'
```

Observable end state: the Playwright run prints PASS for every check at both sizes and
uploads `home-mobile-390.png`, `home-fold-mobile-390.png`, `home-desktop-1440.png`,
`hilux-mobile-390.png`,
`hilux-desktop-1440.png`, `cx5-mobile-390.png`, `cx5-desktop-1440.png` and `report.txt`,
with no sideways scroll and the requested theme id on the first line of the report. The
preview HTML carries `id="MainContent"`,
the token stylesheet before `assets/cb-storefront.css`, `assets/cb-app.js` with `defer`,
the header cart hook, the header search form and the hero heading. A page missing the
token stylesheet is a broken push.

## Gotchas

- The admin preview URL needs a merchant session. Without one it can land on the
  published theme instead, so prove which theme answered by checking for a change only
  this branch carries, never by the URL alone. A theme id that does not exist on the
  shop also falls back to the published theme without a warning, which is why
  `report.txt` names the id that was asked for.
- `shopify theme push` without `--theme` targets the published theme. Always pass the id.
- `npm run push` passes `--ignore config/settings_data.json`, so a code push never wipes
  a setting the merchant saved in the Shopify editor, such as `car_images_api_key`.
  `--include-settings` is the only override, and only when the change really is a
  settings change.
- The theme is a single layout with header and footer groups. Pushing one section file
  (`--only sections/cb-hero.liquid`) is enough to see a section change, but pushing the
  layout needs the whole theme.
- Header search runs on every page, so a broken header hides the whole shop, not one
  section. Check `/`, `/search`, `/cart` and one product page before calling a push good.
- `assets/cb-storefront.css` is hand-written and committed, while `assets/cb-app.js` is
  built from `src/`. Run `npm run build:js` after editing `src/` and commit the rebuilt
  file; CI fails when the bundle and the source disagree.
- Sticky hover, the tap flash, input zoom and reduced motion do not reproduce in
  Chromium's phone emulation. The live run proves layout and overflow only; feel is
  checked on a real phone.
- The cart drawer's exit (`--cb-duration-exit`) must stay under the 220ms timer in
  `src/cart-drawer.ts` that sets `[hidden]`, or the slide is cut off mid-way.
- The preview theme is shared with other work. Do not publish it, do not delete it, and
  do not reset it without saying so in the evidence folder.
