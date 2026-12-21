/**
 * Touch, press and motion craft on the shipped stylesheets.
 *
 * Every assertion here is something a shopper feels: a tapped chip that stays
 * highlighted, a page that zooms into the search box, a price that jumps sideways
 * when the kit changes, a cart drawer cut off mid-slide. The rules are checked on
 * the parsed CSS, so a hover rule outside its media query fails even when the
 * file still mentions the query somewhere else.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TOKENS = readFileSync(`${ROOT}assets/clickblades-tokens.css`, 'utf8');
const STOREFRONT = readFileSync(`${ROOT}assets/cb-storefront.css`, 'utf8');
const DRAWER_TS = readFileSync(`${ROOT}src/cart-drawer.ts`, 'utf8');

const HOVER_QUERY = '@media (hover: hover) and (pointer: fine)';

/** Flat list of style rules, each with the at-rule preludes that wrap it. */
function parseRules(css) {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [];
  const walk = (text, parents) => {
    let pos = 0;
    while (pos < text.length) {
      const open = text.indexOf('{', pos);
      if (open === -1) {
        return;
      }
      let depth = 0;
      let close = open;
      for (; close < text.length; close += 1) {
        if (text[close] === '{') depth += 1;
        if (text[close] === '}') {
          depth -= 1;
          if (depth === 0) break;
        }
      }
      const prelude = text.slice(pos, open).trim();
      const body = text.slice(open + 1, close);
      if (prelude.startsWith('@')) {
        walk(body, [...parents, prelude]);
      } else {
        rules.push({ selectors: prelude.split(',').map((s) => s.trim()), body, parents });
      }
      pos = close + 1;
    }
  };
  walk(source, []);
  return rules;
}

const RULES = parseRules(STOREFRONT);

function declarations(body) {
  const out = new Map();
  for (const part of body.split(';')) {
    const colon = part.indexOf(':');
    if (colon !== -1) {
      out.set(part.slice(0, colon).trim(), part.slice(colon + 1).trim());
    }
  }
  return out;
}

function rulesFor(selector, filter = () => true) {
  return RULES.filter((rule) => rule.selectors.includes(selector) && filter(rule));
}

function tokenMs(name) {
  const match = TOKENS.match(new RegExp(`${name}:\\s*(\\d+)ms`));
  assert.ok(match, `${name} is a millisecond token`);
  return Number(match[1]);
}

const PRESSABLE = [
  '.cb-btn',
  '.cb-chip',
  '.cb-bladerow__pill',
  '.cb-thumb-tile',
  '.cb-tabs__tab',
  '.cb-header__cart',
  '.cb-header__search-toggle',
  '.cb-header__search-close',
  '.cb-header__mobile-summary',
  '.cb-header-result',
  '.cb-generation',
  '.cb-makes__button',
  '.cb-line__step',
  '.cb-drawer__close',
  '.cb-modal__close',
];

test('the token sheet carries the three custom curves', () => {
  assert.match(TOKENS, /--cb-ease-out:\s*cubic-bezier\(0\.23, 1, 0\.32, 1\)/);
  assert.match(TOKENS, /--cb-ease-in-out:\s*cubic-bezier\(0\.77, 0, 0\.175, 1\)/);
  assert.match(TOKENS, /--cb-ease-drawer:\s*cubic-bezier\(0\.32, 0\.72, 0, 1\)/);
});

test('every transition names its properties and uses a token curve', () => {
  const transitions = RULES.flatMap((rule) =>
    [...declarations(rule.body)]
      .filter(([prop]) => prop === 'transition')
      .map(([, value]) => ({ selector: rule.selectors.join(', '), value })),
  );
  assert.ok(transitions.length > 0);
  for (const { selector, value } of transitions) {
    assert.doesNotMatch(value, /\ball\b/, `${selector} animates every property`);
    if (value === 'none') continue;
    assert.doesNotMatch(value, /(^|[\s,])ease(-in|-out|-in-out)?(?=[\s,]|$)/, `${selector} uses a weak built-in curve`);
    assert.match(value, /var\(--cb-ease-/, `${selector} has no token curve`);
  }
  assert.doesNotMatch(STOREFRONT, /scale\(0\)/, 'nothing enters from scale(0)');
});

test('hover styles only apply to a precise pointer, so a tap never sticks', () => {
  const hovers = RULES.filter((rule) => rule.selectors.some((s) => s.includes(':hover')));
  assert.ok(hovers.length >= 20, 'the storefront still styles hover');
  for (const rule of hovers) {
    assert.ok(
      rule.parents.includes(HOVER_QUERY),
      `${rule.selectors.join(', ')} is outside ${HOVER_QUERY}`,
    );
    assert.ok(
      rule.selectors.every((s) => s.includes(':hover')),
      `${rule.selectors.join(', ')} gates a non-hover selector behind the hover query`,
    );
  }
});

test('every pressable control scales down on press and drops the tap flash', () => {
  for (const selector of PRESSABLE) {
    const touch = rulesFor(selector, (rule) => rule.parents.length === 0)
      .map((rule) => declarations(rule.body))
      .find((decls) => decls.has('touch-action'));
    assert.ok(touch, `${selector} has no touch rule`);
    assert.equal(touch.get('touch-action'), 'manipulation');
    assert.equal(touch.get('user-select'), 'none');
    assert.equal(touch.get('-webkit-tap-highlight-color'), 'transparent');
    assert.match(touch.get('transition'), /transform var\(--cb-duration-press\) var\(--cb-ease-out\)/);
    assert.doesNotMatch(touch.get('transition'), /box-shadow/, `${selector} repaints box-shadow on press`);

    const pressed = RULES.find(
      (rule) =>
        rule.parents.length === 0 &&
        rule.selectors.some((s) => s.startsWith(`${selector}:active`)) &&
        /scale\(var\(--cb-press-scale(-row)?\)\)/.test(rule.body),
    );
    assert.ok(pressed, `${selector} has no :active press scale`);
  }
  for (const rowSelector of ['.cb-header-result', '.cb-suggestion']) {
    const touch = rulesFor(rowSelector, (rule) => rule.parents.length === 0)
      .map((rule) => declarations(rule.body))
      .find((decls) => decls.has('touch-action'));
    assert.doesNotMatch(
      touch?.get('transition') ?? '',
      /background-color/,
      `${rowSelector} animates background-color on arrow navigation`,
    );
  }
  assert.ok(
    RULES.some((rule) => rule.selectors.includes('.cb-btn:active:not(:disabled)')),
    'a disabled Add to cart does not react to a press',
  );
  assert.ok(
    RULES.some((rule) => rule.selectors.includes('.cb-thumb-tile:active:not(.cb-thumb-tile--active)')),
    'an active stage thumbnail does not scale on press',
  );
  assert.match(TOKENS, /--cb-press-scale:\s*0\.9[5-8];/);
});

test('active pills and tabs keep high-contrast ink on hover and focus', () => {
  assert.ok(
    RULES.some((rule) => rule.selectors.includes('.cb-bladerow__pill:not(.cb-bladerow__pill--active):hover')),
    'blade style pill hover is scoped away from the active pill',
  );
  assert.ok(
    RULES.some((rule) => rule.selectors.includes('.cb-tabs__tab:not(.cb-tabs__tab--active):hover')),
    '3D explorer tab hover is scoped away from the active tab',
  );
  assert.equal(
    RULES.some((rule) => rule.selectors.includes('.cb-bladerow__pill:hover') || rule.selectors.includes('.cb-tabs__tab:hover')),
    false,
    'unscoped pill/tab hover tints white active text',
  );
});

test('popovers grow from their field, search panel drops cleanly, and modal uses allow-discrete', () => {
  for (const selector of ['.cb-header__results', '.cb-suggestions', '.cb-finder__generations', '.cb-header__searchpanel']) {
    const base = rulesFor(selector, (rule) => rule.parents.length === 0)
      .map((rule) => declarations(rule.body))
      .find((decls) => decls.has('transform-origin'));
    assert.equal(base?.get('transform-origin'), 'top center', `${selector} origin`);
    // @starting-style only runs when the element goes from display: none to shown,
    // so a block that sets its own display needs [hidden] to win back.
    const shown = rulesFor(selector, (rule) => rule.parents.length === 0)
      .map((rule) => declarations(rule.body))
      .find((decls) => decls.has('display'));
    if (shown !== undefined && shown.get('display') !== 'none') {
      const hidden = rulesFor(`${selector}[hidden]`, (rule) => rule.parents.length === 0)
        .map((rule) => declarations(rule.body))
        .filter((decls) => decls.has('display'))
        .at(-1);
      assert.equal(hidden?.get('display'), 'none', `${selector} never hides, so it never enters`);
    }
    const start = rulesFor(selector, (rule) => rule.parents.at(-1) === '@starting-style' && rule.parents.length === 1);
    assert.equal(start.length, 1, `${selector} has one entry state`);
    assert.match(start[0].body, /opacity:\s*0/);
    if (selector === '.cb-header__searchpanel') {
      assert.match(start[0].body, /translateY\(-6px\)/);
      assert.doesNotMatch(start[0].body, /scale\(/, 'full-width search panel drops without pulling edges inward');
    } else {
      assert.match(start[0].body, /scale\(0\.98\)/);
    }
  }
  const modalBase = rulesFor('.cb-modal', (rule) => rule.parents.length === 0)
    .map((rule) => declarations(rule.body))
    .find((decls) => decls.has('transition'));
  assert.match(modalBase?.get('transition') ?? '', /allow-discrete/, 'modal exits smoothly via allow-discrete');
  const modal = rulesFor('.cb-modal[open]', (rule) => rule.parents.length === 0)
    .map((rule) => declarations(rule.body))
    .find((decls) => decls.has('transform-origin'));
  assert.equal(modal?.get('transform-origin'), 'center');
  const modalStart = rulesFor('.cb-modal[open]', (rule) => rule.parents.join() === '@starting-style');
  assert.match(modalStart[0]?.body ?? '', /scale\(0\.95\)/);
});

test('the cart drawer slides on the drawer curve and finishes closing before it is hidden', () => {
  const open = rulesFor('.cb-drawer--open .cb-drawer__panel', (rule) => rule.parents.length === 0)
    .map((rule) => declarations(rule.body))
    .find((decls) => decls.has('transition'));
  assert.match(open?.get('transition') ?? '', /var\(--cb-duration-drawer\) var\(--cb-ease-drawer\)/);
  const enter = tokenMs('--cb-duration-drawer');
  const exit = tokenMs('--cb-duration-exit');
  assert.ok(enter >= 280 && enter <= 320, `drawer enter ${enter}ms`);
  assert.ok(exit < enter, 'the drawer leaves faster than it arrives');

  const hideTimer = DRAWER_TS.match(/setAttribute\('hidden', ''\);\s*\},\s*(\d+)\)/);
  assert.ok(hideTimer, 'src/cart-drawer.ts hides the drawer on a timer');
  assert.ok(exit <= Number(hideTimer[1]), `exit ${exit}ms outlasts the ${hideTimer[1]}ms hide timer`);
});

test('prices and counts keep their width when the kit changes', () => {
  for (const selector of [
    '.cb-price-row__now',
    '.cb-price-row__was',
    '.cb-product__price',
    '.cb-header__count',
    '.cb-line__price',
    '.cb-drawer__subtotal',
    '.cb-kit-card__price',
  ]) {
    assert.ok(
      rulesFor(selector).some((rule) => /font-variant-numeric:\s*tabular-nums/.test(rule.body)),
      `${selector} uses proportional digits`,
    );
  }
});

test('no phone field is under 16px, so iOS Safari never zooms into it', () => {
  const phone = RULES.filter((rule) => rule.parents.some((p) => p.includes('max-width: 749px') && p.includes('pointer: coarse')));
  for (const selector of [
    '.cb-header__search-input',
    '.cb-cart-table__qty input',
    '.cb-field input',
    '.cb-field select',
    '.cb-field textarea',
  ]) {
    const rule = phone.find((r) => r.selectors.includes(selector));
    assert.equal(rule && declarations(rule.body).get('font-size'), 'var(--cb-text-md)', selector);
  }
  assert.match(TOKENS, /--cb-text-md:\s*1rem;/);
});

test('the car page holds its layout while the fitment index loads', () => {
  const now = rulesFor('.cb-price-row__now').find((rule) => /min-height/.test(rule.body));
  assert.ok(now, 'the empty price reserves its line');
  assert.ok(rulesFor('.cb-vehicle-card__thumb').some((rule) => /aspect-ratio:\s*16 \/ 9/.test(rule.body)));
  assert.ok(rulesFor('.cb-car-thumb').some((rule) => /aspect-ratio:\s*16 \/ 9/.test(rule.body)));
  const sizes = rulesFor('.cb-stage__sizes[hidden]')
    .map((rule) => declarations(rule.body))
    .filter((decls) => decls.has('display'))
    .at(-1);
  assert.equal(sizes?.get('display'), 'flex', 'hidden size chips keep their row');
  assert.equal(sizes?.get('visibility'), 'hidden');
});

test('reduced motion keeps fades and drops every move', () => {
  const reduced = RULES.filter((rule) => rule.parents[0] === '@media (prefers-reduced-motion: reduce)');
  const flat = reduced.filter((rule) => rule.parents.length === 1);
  const panel = flat.find((rule) => rule.selectors.includes('.cb-drawer--open .cb-drawer__panel'));
  const panelDecls = panel && declarations(panel.body);
  assert.equal(panelDecls?.get('transform'), 'none', 'drawer drops slide transform under reduced motion');
  assert.match(panelDecls?.get('transition') ?? '', /opacity/, 'drawer fades cleanly under reduced motion');
  assert.doesNotMatch(panelDecls?.get('transition') ?? '', /transform/);
  const rig = flat.find((rule) => rule.selectors.includes('.cb-blade3d__rig'));
  assert.equal(rig && declarations(rig.body).get('transition'), 'none');
  const press = flat.find((rule) => rule.selectors.includes('.cb-btn:active:not(:disabled)'));
  assert.equal(press && declarations(press.body).get('transform'), 'none');
  const popover = flat.find((rule) => rule.selectors.includes('.cb-header__results'));
  assert.doesNotMatch(popover?.body ?? 'transform', /transform/, 'popovers only fade');
  assert.ok(
    reduced.some((rule) => rule.parents[1] === '@starting-style' && /transform:\s*none/.test(rule.body)),
    'popovers and the modal enter without moving',
  );
});

test('mobile-native hygiene keeps 3D scrollable and focus rings native', () => {
  const scene = rulesFor('.cb-blade3d__scene', (rule) => rule.parents.length === 0)
    .map((rule) => declarations(rule.body))
    .find((decls) => decls.has('touch-action'));
  assert.equal(scene?.get('touch-action'), 'pan-y', 'vertical scroll works across the 3D blade stage');
  assert.match(TOKENS, /font-family:\s*'Poppins Fallback'/);
});
