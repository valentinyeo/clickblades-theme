/**
 * Small DOM helpers for the storefront script.
 *
 * The theme ships one bundle and the shop can be viewed with a stale index, so
 * every helper returns null rather than throwing on missing markup, and every
 * node is built with textContent instead of innerHTML.
 */

/** An element spec used by make(). Only the keys given are applied. */
export interface ElementSpec {
  readonly class?: string;
  readonly text?: string;
  readonly attrs?: Readonly<Record<string, string>>;
  readonly children?: readonly (Node | null)[];
}

/** Query one element, null when absent. */
export function qs<T extends Element>(selector: string, root: ParentNode = document): T | null {
  return root.querySelector<T>(selector);
}

/** Query every matching element as an array. */
export function qsa<T extends Element>(selector: string, root: ParentNode = document): T[] {
  return [...root.querySelectorAll<T>(selector)];
}

/** Build an element. Missing markup never throws; this only writes what it is given. */
export function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  spec: ElementSpec = {},
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (spec.class !== undefined) {
    element.className = spec.class;
  }
  if (spec.text !== undefined) {
    element.textContent = spec.text;
  }
  for (const [name, value] of Object.entries(spec.attrs ?? {})) {
    element.setAttribute(name, value);
  }
  for (const child of spec.children ?? []) {
    if (child !== null) {
      element.append(child);
    }
  }
  return element;
}

/** Listen for clicks on an element or the document when it exists. */
export function onClick(target: EventTarget | null, handler: (event: MouseEvent) => void): void {
  if (target === null) {
    return;
  }
  target.addEventListener('click', (event) => {
    if (event instanceof MouseEvent) {
      handler(event);
    }
  });
}

/** Listen for a key press on the document. */
export function onKey(key: string, handler: (event: KeyboardEvent) => void): void {
  document.addEventListener('keydown', (event) => {
    if (event.key === key) {
      handler(event);
    }
  });
}

/** Read the JSON payload a Liquid template embedded in a script tag. */
export function readEmbeddedJson(selector: string): unknown {
  const source = qs<HTMLScriptElement>(selector);
  if (source === null) {
    return null;
  }
  try {
    return JSON.parse(source.textContent ?? 'null') as unknown;
  } catch {
    return null;
  }
}

const AUD = new Intl.NumberFormat('en-AU', {
  style: 'currency',
  currency: 'AUD',
  minimumFractionDigits: 2,
});

/** Format a dollar amount the way the store quotes prices. */
export function money(value: number): string {
  return AUD.format(value);
}

/** Store one value under a data attribute on an element. */
export function setData(element: HTMLElement, key: string, value: string): void {
  element.dataset[key] = value;
}

/** Read a data attribute, empty string when absent. */
export function data(element: HTMLElement, key: string): string {
  return element.dataset[key] ?? '';
}

/** Replace the children of a container when both exist. */
export function replace(container: Element | null, children: readonly (Node | null)[]): void {
  if (container === null) {
    return;
  }
  container.replaceChildren(...children.filter((child): child is Node => child !== null));
}

/** Show or hide an element without leaving it focusable. */
export function show(element: Element | null, visible: boolean): void {
  if (element === null) {
    return;
  }
  element.toggleAttribute('hidden', !visible);
}

/** True when the visitor asks the operating system for reduced motion. */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}
