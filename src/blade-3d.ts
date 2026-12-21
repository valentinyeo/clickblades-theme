/**
 * 3D wiper blade viewer.
 *
 * Two ways to show one blade, chosen by the shop owner in the theme customizer:
 *
 * 1. A real `.glb` CAD model per blade family, published as a meta tag by
 *    `layout/theme.liquid` and rendered with Google's `<model-viewer>` web
 *    component, loaded lazily the first time a 3D view is painted.
 * 2. With no `.glb` yet, a drawn blade in CSS 3D that a pointer drag or the
 *    arrow keys rotate. This is what a shopper (and the warehouse) can look at
 *    today, before Matt's CAD files exist, and it never depends on a CDN.
 *
 * The same viewer sits on the home page section and inside the product page
 * blade stage, so one controller paints every host on the page.
 */

import { make, prefersReducedMotion, qsa } from './dom.ts';
import type { BladeStyle, KitKey } from './kit.ts';

/** The three blade families the shop can show in 3D. */
export type Blade3dVariant = 'standard' | 'spray' | 'rear';

/** The optional `.glb` URL for each blade family, empty when unset. */
export interface Blade3dUrls {
  readonly standard: string;
  readonly spray: string;
  readonly rear: string;
}

/** Which blade the viewer shows, from the product page state. */
export interface Blade3dChoice {
  readonly style: BladeStyle;
  readonly kitKey: KitKey;
}

/** The viewer every host on the page follows. */
export interface Blade3dController {
  readonly select: (choice: Blade3dChoice) => void;
  readonly choice: () => Blade3dChoice;
}

/** No model configured: the drawn CSS blade is the view. */
export const NO_BLADE_3D_URLS: Blade3dUrls = { standard: '', spray: '', rear: '' };

/** The meta tag each optional model URL is published under. */
const META_NAME: Readonly<Record<Blade3dVariant, string>> = {
  standard: 'cb-blade-3d-standard',
  spray: 'cb-blade-3d-spray',
  rear: 'cb-blade-3d-rear',
};

const MODEL_VIEWER_SRC = 'https://unpkg.com/@google/model-viewer/dist/model-viewer.min.js';
const MODEL_VIEWER_ATTR = 'data-cb-model-viewer';
const DEFAULT_CHOICE: Blade3dChoice = { style: 'standard', kitKey: 'front' };
const START_X = 14;
const START_Y = -26;
const LIMIT_X = 26;
const LIMIT_Y = 62;
const KEY_STEP = 8;
const NO_3D_NOTE = 'Interactive 3D preview · Upload .glb CAD model in Theme Settings';

/** The variant of blade one choice asks for. A rear kit wins over the style. */
export function blade3dVariant(choice: Blade3dChoice): Blade3dVariant {
  if (choice.kitKey === 'rear') {
    return 'rear';
  }
  return choice.style === 'spray' ? 'spray' : 'standard';
}

/** Read the three optional model URLs from a meta tag reader. */
export function parseBlade3dUrls(read: (name: string) => string | null): Blade3dUrls {
  const one = (name: string): string => (read(name) ?? '').trim();
  return {
    standard: one(META_NAME.standard),
    spray: one(META_NAME.spray),
    rear: one(META_NAME.rear),
  };
}

/** Read the three optional model URLs the layout published. */
export function readBlade3dUrls(root: ParentNode = document): Blade3dUrls {
  return parseBlade3dUrls((name) => {
    const meta = root.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
    return meta === null ? null : meta.getAttribute('content');
  });
}

/**
 * The model to load for one choice, or null when no model is configured.
 *
 * A missing model for the chosen family falls back to the standard beam rather
 * than to a blank viewer, so one upload covers the whole shop.
 */
export function selectBlade3dUrl(urls: Blade3dUrls, choice: Blade3dChoice): string | null {
  const preferred = blade3dVariant(choice);
  const order: readonly Blade3dVariant[] =
    preferred === 'standard' ? ['standard'] : [preferred, 'standard'];
  for (const variant of order) {
    const url = urls[variant];
    if (url !== '') {
      return url;
    }
  }
  return null;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** Load the model-viewer component once, on first paint of a real model. */
function ensureModelViewer(): void {
  if (document.querySelector(`script[${MODEL_VIEWER_ATTR}]`) !== null) {
    return;
  }
  document.head.append(
    make('script', {
      attrs: { type: 'module', src: MODEL_VIEWER_SRC, [MODEL_VIEWER_ATTR]: 'true' },
    }),
  );
}

function bladeLabel(variant: Blade3dVariant): string {
  if (variant === 'spray') {
    return 'Spray Wiper blade';
  }
  return variant === 'rear' ? 'Rear wiper blade' : 'Standard beam blade';
}

/** One jet pin, drawn on the spray blade only. */
function jetPin(index: number): HTMLElement {
  return make('span', {
    class: 'cb-blade3d__jet',
    attrs: { 'aria-hidden': 'true' },
    children: [
      make('span', { class: 'cb-blade3d__nozzle' }),
      make('span', { class: 'cb-blade3d__spray' }),
      index === 0 ? make('span', { class: 'cb-blade3d__pin', text: 'Built-in wash jet' }) : null,
    ],
  });
}

/** The drawn blade: a beam, a rubber edge, a clip, and jets on the spray arm. */
function buildBlade(variant: Blade3dVariant): HTMLElement {
  const blade = make('div', { class: `cb-blade3d__blade cb-blade3d__blade--${variant}` });
  blade.append(
    make('span', { class: 'cb-blade3d__spine', attrs: { 'aria-hidden': 'true' } }),
    make('span', { class: 'cb-blade3d__edge', attrs: { 'aria-hidden': 'true' } }),
    make('span', { class: 'cb-blade3d__clip', attrs: { 'aria-hidden': 'true' } }),
  );
  if (variant === 'spray') {
    const jets = make('span', { class: 'cb-blade3d__jets', attrs: { 'aria-hidden': 'true' } });
    jets.append(jetPin(0), jetPin(1), jetPin(2));
    blade.append(jets);
  }
  return blade;
}

/** Make the drawn scene rotatable by pointer drag and by the arrow keys. */
function makeDraggable(scene: HTMLElement, rig: HTMLElement): void {
  let rotateX = START_X;
  let rotateY = START_Y;
  let activePointerId: number | null = null;
  let lastX = 0;
  let lastY = 0;

  const paint = (): void => {
    rig.style.transform = `rotateX(${String(rotateX)}deg) rotateY(${String(rotateY)}deg)`;
  };

  scene.addEventListener('pointerdown', (event) => {
    if (activePointerId !== null) {
      return;
    }
    activePointerId = event.pointerId;
    lastX = event.clientX;
    lastY = event.clientY;
    scene.classList.add('is-dragging');
    scene.setPointerCapture(event.pointerId);
  });
  scene.addEventListener('pointermove', (event) => {
    if (activePointerId !== event.pointerId) {
      return;
    }
    rotateY = clamp(rotateY + (event.clientX - lastX) * 0.45, -LIMIT_Y, LIMIT_Y);
    rotateX = clamp(rotateX - (event.clientY - lastY) * 0.3, -LIMIT_X, LIMIT_X);
    lastX = event.clientX;
    lastY = event.clientY;
    paint();
  });
  const release = (event: PointerEvent): void => {
    if (activePointerId !== event.pointerId) {
      return;
    }
    activePointerId = null;
    scene.classList.remove('is-dragging');
  };
  scene.addEventListener('pointerup', release);
  scene.addEventListener('pointercancel', release);
  scene.addEventListener('keydown', (event) => {
    const step: Partial<Record<string, readonly [number, number]>> = {
      ArrowLeft: [-KEY_STEP, 0],
      ArrowRight: [KEY_STEP, 0],
      ArrowUp: [0, -KEY_STEP],
      ArrowDown: [0, KEY_STEP],
    };
    const move = step[event.key];
    if (move === undefined) {
      return;
    }
    event.preventDefault();
    rotateY = clamp(rotateY + move[0], -LIMIT_Y, LIMIT_Y);
    rotateX = clamp(rotateX + move[1], -LIMIT_X, LIMIT_X);
    paint();
  });
  paint();
}

/** The drawn CSS 3D blade, used until a real model is uploaded. */
function buildScene(choice: Blade3dChoice): HTMLElement {
  const variant = blade3dVariant(choice);
  const label = bladeLabel(variant);
  const rig = make('div', { class: 'cb-blade3d__rig' });
  rig.append(buildBlade(variant));
  const scene = make('div', {
    class: 'cb-blade3d__scene',
    attrs: {
      tabindex: '0',
      role: 'img',
      'aria-label': `${label}. Drag, or use the arrow keys, to rotate the 3D view.`,
    },
    children: [rig],
  });
  makeDraggable(scene, rig);
  return make('div', {
    class: 'cb-blade3d',
    children: [
      scene,
      make('p', { class: 'cb-blade3d__note', text: NO_3D_NOTE }),
    ],
  });
}

/** The model-viewer element, once a `.glb` URL is configured. */
function buildModel(url: string, choice: Blade3dChoice): HTMLElement {
  ensureModelViewer();
  const viewer = document.createElement('model-viewer');
  viewer.className = 'cb-blade3d__model';
  viewer.setAttribute('src', url);
  viewer.setAttribute('alt', `Interactive 3D ${bladeLabel(blade3dVariant(choice))}`);
  viewer.setAttribute('camera-controls', '');
  if (!prefersReducedMotion()) {
    viewer.setAttribute('auto-rotate', '');
  }
  viewer.setAttribute('touch-action', 'pan-y');
  viewer.setAttribute('shadow-intensity', '1');
  viewer.setAttribute('loading', 'lazy');
  return make('div', { class: 'cb-blade3d', children: [viewer] });
}

/** Paint one host with the model, or the drawn blade when no model exists. */
function renderHost(host: HTMLElement, urls: Blade3dUrls, choice: Blade3dChoice): void {
  const url = selectBlade3dUrl(urls, choice);
  host.replaceChildren(url === null ? buildScene(choice) : buildModel(url, choice));
}

/**
 * Wire every 3D host, the home page tabs and the product page blade tiles.
 * Safe to call on a page with no 3D markup: it returns an inert controller.
 */
export function mountBlade3d(): Blade3dController {
  let choice = DEFAULT_CHOICE;
  const inert: Blade3dController = {
    select: (next) => {
      choice = next;
    },
    choice: () => choice,
  };
  if (typeof document === 'undefined') {
    return inert;
  }
  const urls = readBlade3dUrls(document);
  const hosts = qsa<HTMLElement>('[data-cb-blade-3d]');
  if (hosts.length === 0) {
    return inert;
  }

  const paint = (): void => {
    for (const host of hosts) {
      renderHost(host, urls, choice);
    }
  };
  const select = (next: Blade3dChoice): void => {
    choice = next;
    paint();
  };

  for (const tab of qsa<HTMLButtonElement>('[data-cb-blade-3d-tab]')) {
    tab.addEventListener('click', () => {
      const variant = tab.dataset['cbBlade3dTab'];
      if (variant === 'spray') {
        select({ style: 'spray', kitKey: 'front' });
      } else if (variant === 'rear') {
        select({ style: 'standard', kitKey: 'rear' });
      } else {
        select({ style: 'standard', kitKey: 'front' });
      }
      for (const other of qsa<HTMLElement>('[data-cb-blade-3d-tab]')) {
        const active = other === tab;
        other.setAttribute('aria-selected', active ? 'true' : 'false');
        other.classList.toggle('cb-tabs__tab--active', active);
      }
    });
  }

  // The product stage swaps its blade drawing for the 3D viewer, and back.
  const panel = document.querySelector<HTMLElement>('[data-cb-blade-3d-panel]');
  const kitGroup = document.querySelector<HTMLElement>('[data-cb-stage-kit]');
  const setView = (threeD: boolean): void => {
    if (panel !== null) {
      panel.toggleAttribute('hidden', !threeD);
    }
    if (kitGroup !== null) {
      kitGroup.toggleAttribute('hidden', threeD);
    }
    for (const tile of qsa<HTMLElement>('[data-cb-stage-view]')) {
      const active = (tile.dataset['cbStageView'] === '3d') === threeD;
      tile.classList.toggle('cb-thumb-tile--active', active);
      if (active) {
        tile.setAttribute('aria-current', 'true');
      } else {
        tile.removeAttribute('aria-current');
      }
    }
  };
  for (const opener of qsa<HTMLElement>('[data-cb-stage-view]')) {
    opener.addEventListener('click', () => {
      setView(opener.dataset['cbStageView'] === '3d');
    });
  }

  paint();
  return { select, choice: () => choice };
}
