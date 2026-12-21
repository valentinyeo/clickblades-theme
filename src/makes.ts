/**
 * Makes grid.
 *
 * The homepage and the Shop by Make page cannot list 82 makes from Liquid, so
 * the grid is hydrated from the same fitment index the finder uses. Choosing a
 * make hands it to the finder on the page; with no finder it opens the finder
 * page for that make.
 */

import { data, make, onClick, qs, qsa, setData, show } from './dom.ts';
import { FIND_MAKE_EVENT } from './finder.ts';
import { listMakes, listModels } from './fitment.ts';
import type { FitmentIndex } from './types.ts';

/** Mount every makes grid on the page. Safe to call more than once. */
export function mountMakes(index: FitmentIndex): void {
  const roots = qsa<HTMLElement>('[data-cb-makes]');
  if (roots.length === 0) {
    return;
  }
  const makes = listMakes(index);
  const modelCount = new Map<string, number>();
  for (const makeName of makes) {
    modelCount.set(makeName, listModels(index, makeName).length);
  }

  for (const root of roots) {
    if (root.dataset['cbMounted'] === 'true') {
      continue;
    }
    setData(root, 'cbMounted', 'true');

    const list = qs<HTMLElement>('[data-cb-makes-list]', root);
    const count = qs<HTMLElement>('[data-cb-makes-count]', root);
    const finderPage = data(root, 'cbFinderPage') || '/pages/shop-by-make';

    if (count !== null) {
      count.textContent = String(makes.length);
    }
    if (list === null) {
      continue;
    }

    list.replaceChildren(
      ...makes.map((makeName) => {
        const countForMake = modelCount.get(makeName) ?? 0;
        return make('li', {
          class: 'cb-makes__item',
          children: [
            make('button', {
              class: 'cb-makes__button',
              attrs: { type: 'button', 'data-cb-make-link': makeName },
              children: [
                make('span', { class: 'cb-makes__name', text: makeName }),
                make('span', {
                  class: 'cb-makes__meta',
                  text: `${String(countForMake)} ${countForMake === 1 ? 'model' : 'models'}`,
                }),
              ],
            }),
          ],
        });
      }),
    );
    show(list, true);
  }

  onClick(document, (event) => {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    const button = target.closest<HTMLElement>('[data-cb-make-link]');
    if (button === null) {
      return;
    }
    const makeName = data(button, 'cbMakeLink');
    if (makeName === '') {
      return;
    }
    const finder = qs<HTMLElement>('[data-cb-finder]');
    if (finder === null) {
      const root = qs<HTMLElement>('[data-cb-makes]');
      const page = root === null ? '/pages/shop-by-make' : data(root, 'cbFinderPage');
      window.location.assign(`${page === '' ? '/pages/shop-by-make' : page}?make=${encodeURIComponent(makeName)}`);
      return;
    }
    document.dispatchEvent(new CustomEvent(FIND_MAKE_EVENT, { detail: { make: makeName } }));
  });
}
