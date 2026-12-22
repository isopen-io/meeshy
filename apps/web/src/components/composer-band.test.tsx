import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { stubPrototype } from '@/test-support/prototype-patch';

import { COMPOSER_BAND_EXIT_MS, ComposerBand } from './composer-band';

let root: Root | null = null;
let host: HTMLElement;

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
});
afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const render = (open: boolean) => {
  if (root === null) {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  }
  act(() => root?.render(<ComposerBand>{open ? <p id="citation" data-composer-reply="">Bonjour</p> : null}</ComposerBand>));
};

/** Le navigateur anime ; le témoin, lui, attend la fin du fondu. */
const withAnimation = () => ({
  finish: () => new Promise((resolve) => setTimeout(resolve, COMPOSER_BAND_EXIT_MS + 20)),
  restore: stubPrototype(Element.prototype, 'animate', () => ({}) as Animation),
});

describe('une bande au-dessus de la ligne (#25712)', () => {
  test('ouverte, elle appelle la plaque ; fermée, elle ne l’appelle plus tout de suite', () => {
    render(true);
    expect(host.querySelector('[data-composer-band] [data-composer-reply]')).not.toBeNull();
    render(false);
    expect(host.querySelector('[data-composer-band]')).toBeNull();
    expect(host.querySelector('[data-composer-reply]')).toBeNull();
  });

  test('elle finit de s’effacer à sa place, inerte et sans ancre, puis quitte la page', async () => {
    const animation = withAnimation();
    render(true);
    render(false);
    const leaving = host.querySelector('.composer-band-leaving')!;
    expect(leaving.textContent).toBe('Bonjour');
    expect(leaving.hasAttribute('inert')).toBe(true);
    expect(leaving.getAttribute('aria-hidden')).toBe('true');
    expect(host.querySelector('[data-composer-band], [data-composer-reply], #citation')).toBeNull();
    await animation.finish();
    expect(leaving.childElementCount).toBe(0);
    animation.restore();
  });

  test('rouverte pendant sa sortie, elle ne se montre qu’une fois', () => {
    const animation = withAnimation();
    render(true);
    render(false);
    render(true);
    expect(host.textContent).toBe('Bonjour');
    animation.restore();
  });
});

describe('la plaque de verre de la barre (#25712)', () => {
  const css = readFileSync(new URL('../styles/thread-composer.css', import.meta.url), 'utf8');
  const shown = css.slice(css.indexOf('/* LA PLAQUE PARAÎT'));

  test('elle est invisible par défaut et change en fondu', () => {
    const rule = /\.thread-composer-plate \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toContain('opacity: 0');
    expect(rule).toContain('transition:');
  });

  test('une bande, un panneau, une modification ou un aperçu de lien la font paraître ; ni le focus ni le texte', () => {
    for (const anchor of ['[data-composer-band]', '[data-composer-panel]', '[data-composer-edit]', '[data-composer-content-card]']) {
      expect(shown).toContain(anchor);
    }
    expect(shown).not.toContain(':focus');
  });
});
