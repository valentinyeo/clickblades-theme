/**
 * Photo zoom for the car page. Loaded with `defer` from layout/theme.liquid.
 *
 * Any element with `data-cb-zoom` makes the photos inside it zoomable: a mouse
 * magnifies under the pointer, and a click, tap, Enter or Space opens the photo
 * in a lightbox. cb-app.js replaces the blade and car photos whenever the kit
 * changes, so listeners sit on the host and an observer prepares new photos.
 */
(() => {
  'use strict';

  const LIGHTBOX_WIDTH = 1280;
  const MAGNIFY = 2.5;
  const finePointer = window.matchMedia(
    '(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)',
  );

  function element(tag, className, attrs = {}) {
    const node = document.createElement(tag);
    node.className = className;
    for (const [name, value] of Object.entries(attrs)) {
      node.setAttribute(name, value);
    }
    return node;
  }

  /** The same photo at lightbox size, or null when the URL has no smaller width to raise. */
  function largerSource(src) {
    const url = new URL(src, document.baseURI);
    const width = Number(url.searchParams.get('width'));
    if (!(width > 0 && width < LIGHTBOX_WIDTH)) {
      return null;
    }
    url.searchParams.set('width', String(LIGHTBOX_WIDTH));
    return url.href;
  }

  function createLightbox() {
    const dialog = element('dialog', 'cb-modal cb-lightbox', {
      'aria-labelledby': 'cb-lightbox-title',
    });
    const panel = element('div', 'cb-modal__panel');
    const head = element('div', 'cb-modal__head');
    const title = element('p', 'cb-lightbox__title', { id: 'cb-lightbox-title' });
    const close = element('button', 'cb-modal__close', {
      type: 'button',
      'aria-label': 'Close photo',
    });
    close.textContent = '×';
    const view = element('div', 'cb-lightbox__view');
    const toggle = element('button', 'cb-lightbox__toggle', {
      type: 'button',
      'aria-label': 'Magnify photo',
      'aria-pressed': 'false',
    });
    const photo = element('img', 'cb-lightbox__photo', { alt: '' });
    toggle.append(photo);
    view.append(toggle);
    head.append(title, close);
    panel.append(head, view);
    dialog.append(panel);
    document.body.append(dialog);

    function fit() {
      photo.style.width = '';
      toggle.setAttribute('aria-pressed', 'false');
    }

    /** Magnify around the tapped point, then let the shopper scroll the rest. */
    function magnify(event) {
      const box = photo.getBoundingClientRect();
      if (photo.naturalWidth === 0 || box.width === 0) {
        return;
      }
      const shown = Math.min(box.width, (box.height * photo.naturalWidth) / photo.naturalHeight);
      const keyboard = event.detail === 0;
      const letterbox = (box.width - shown) / 2;
      const atX = keyboard ? 0.5 : (event.clientX - box.left - letterbox) / shown;
      const atY = keyboard ? 0.5 : (event.clientY - box.top) / box.height;
      photo.style.width = `${Math.round(shown * MAGNIFY)}px`;
      toggle.setAttribute('aria-pressed', 'true');
      view.scrollLeft = atX * photo.offsetWidth - view.clientWidth / 2;
      view.scrollTop = atY * photo.offsetHeight - view.clientHeight / 2;
    }

    toggle.addEventListener('click', (event) => {
      if (toggle.getAttribute('aria-pressed') === 'true') {
        fit();
      } else {
        magnify(event);
      }
    });
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) {
        dialog.close();
      }
    });
    window.addEventListener('resize', fit);

    return (source) => {
      const src = source.currentSrc || source.src;
      fit();
      title.textContent = source.alt || 'Photo';
      photo.alt = source.alt;
      photo.src = src;
      if (!dialog.open) {
        dialog.showModal();
      }
      const larger = largerSource(src);
      if (larger !== null) {
        // The page-size photo stays up if the larger one never arrives.
        const preload = new Image();
        preload.addEventListener('load', () => {
          if (photo.src === src) {
            photo.src = larger;
          }
        });
        preload.src = larger;
      }
    };
  }

  let openLightbox = null;

  function open(photo) {
    photo.classList.remove('cb-zoom-live');
    openLightbox ??= createLightbox();
    openLightbox(photo);
  }

  function photoFor(host, target) {
    return target === host ? host.querySelector('img') : target.closest('img');
  }

  /** Photos arrive as plain images; make each one a labelled keyboard stop. */
  function preparePhotos(host) {
    for (const photo of host.querySelectorAll('img')) {
      photo.tabIndex = 0;
      photo.setAttribute('role', 'button');
      photo.setAttribute('aria-haspopup', 'dialog');
      photo.setAttribute('aria-label', photo.alt === '' ? 'Zoom photo' : `Zoom photo: ${photo.alt}`);
    }
  }

  /** Layout offsets ignore the transform, so the sum holds while magnified. */
  function magnifyUnderPointer(photo, event) {
    const parent = photo.offsetParent;
    if (parent === null) {
      return;
    }
    const box = parent.getBoundingClientRect();
    const x = (event.clientX - box.left - parent.clientLeft - photo.offsetLeft) / photo.offsetWidth;
    const y = (event.clientY - box.top - parent.clientTop - photo.offsetTop) / photo.offsetHeight;
    photo.style.setProperty('--cb-zoom-x', `${x * 100}%`);
    photo.style.setProperty('--cb-zoom-y', `${y * 100}%`);
    photo.classList.add('cb-zoom-live');
  }

  for (const host of document.querySelectorAll('[data-cb-zoom]')) {
    preparePhotos(host);
    new MutationObserver(() => preparePhotos(host)).observe(host, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['alt'],
    });

    host.addEventListener('click', (event) => {
      const photo = photoFor(host, event.target);
      if (photo !== null) {
        open(photo);
      }
    });
    host.addEventListener('keydown', (event) => {
      if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('img')) {
        event.preventDefault();
        open(event.target);
      }
    });
    host.addEventListener('pointermove', (event) => {
      if (event.pointerType === 'mouse' && finePointer.matches && event.target.matches('img')) {
        magnifyUnderPointer(event.target, event);
      }
    });
    host.addEventListener('pointerout', (event) => {
      event.target.classList.remove('cb-zoom-live');
    });
  }
})();
