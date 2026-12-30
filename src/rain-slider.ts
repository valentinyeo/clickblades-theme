/**
 * Rain wiper before/after slider.
 *
 * The homepage draws the same wet windscreen twice: a hazy copy for worn blades
 * and a clear one for Click Blades. The range input decides where one ends and
 * the other starts by writing `--cb-wipe-pos` on the slider; the stylesheet does
 * the rest, so the frame still reads correctly before this script runs.
 */

import { qs, qsa, setData } from './dom.ts';

/** Mount every rain slider on the page. Safe to call more than once. */
export function mountRainSlider(): void {
  for (const root of qsa<HTMLElement>('[data-cb-rain-slider]')) {
    const range = qs<HTMLInputElement>('[data-cb-rain-range]', root);
    if (range === null || root.dataset['cbMounted'] === 'true') {
      continue;
    }
    setData(root, 'cbMounted', 'true');

    const sync = (): void => {
      root.style.setProperty('--cb-wipe-pos', `${range.value}%`);
    };
    range.addEventListener('input', sync);
    // A browser can restore an earlier range value on reload.
    sync();
  }
}
