import { readFileSync } from 'node:fs';
import { useState } from 'react';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { createActMounter, typeInto } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { LAYER_MOTION_MS } from '@/lib/view/layer-presence';

import { ListSearchBar } from './list-search-bar';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => mounter.unmountAll());

function Harness({ initial = '', communities = true }: { readonly initial?: string; readonly communities?: boolean }) {
  const [query, setQuery] = useState(initial);
  const [focused, setFocused] = useState(false);
  return (
    <ListSearchBar
      language="fr"
      query={query}
      onQuery={setQuery}
      focused={focused}
      onFocusChange={setFocused}
      away={false}
      reduced={false}
      barRef={() => {}}
      communities={communities && focused && query === '' ? () => <p data-probe-communities>Mes communautés</p> : null}
    />
  );
}

const input = (host: HTMLElement): HTMLInputElement => host.querySelector('input[type="search"]') as HTMLInputElement;
const clearButton = (host: HTMLElement): HTMLButtonElement | null => host.querySelector('button[aria-label="Effacer"]');

describe('ListSearchBar — l’effacement se voit, se touche et rend la main au champ (#21704)', () => {
  test('aucun effacement sur un champ vide', async () => {
    const host = await mounter.mount(<Harness />);
    expect(clearButton(host)).toBeNull();
  });

  test('une requête fait entrer un effacement de 44 px, nommé, en pop', async () => {
    const host = await mounter.mount(<Harness initial="ami" />);
    const button = clearButton(host);
    expect(button).not.toBeNull();
    expect(button?.className).toContain('size-11');
    expect(button?.hasAttribute('data-search-clear')).toBe(true);
    expect(button?.querySelector('[title]')).toBeNull();
  });

  test('toucher l’effacement vide la recherche et rend le focus au champ', async () => {
    const host = await mounter.mount(<Harness initial="ami" />);
    await mounter.click(clearButton(host));
    expect(input(host).value).toBe('');
    expect(document.activeElement).toBe(input(host));
    expect(clearButton(host)).toBeNull();
  });
});

describe('ListSearchBar — la recherche globale est toujours à portée (#21704)', () => {
  test('un lien « Recherche globale » de 44 px, au repos, mène à la recherche générale', async () => {
    const host = await mounter.mount(<Harness />);
    const link = host.querySelector('a[aria-label="Recherche globale"]');
    expect(link).not.toBeNull();
    expect(link?.className).toContain('size-11');
    expect(link?.getAttribute('href')).toContain('search=');
  });

  test('le lien emporte la requête en cours', async () => {
    const host = await mounter.mount(<Harness initial="ami" />);
    expect(host.querySelector('a[aria-label="Recherche globale"]')?.getAttribute('href')).toContain('search=ami');
  });
});

describe('ListSearchBar — le focus se porte sur la boîte, jamais en demi-anneau sur la saisie (#21704)', () => {
  test('la boîte est un bloc de champ, la loupe et la boîte portent leurs crochets', async () => {
    const host = await mounter.mount(<Harness />);
    const box = host.querySelector('[data-search-box]');
    expect(box?.classList.contains('field-box')).toBe(true);
    expect(box?.querySelector('[data-search-loupe]')).not.toBeNull();
  });

  test('la feuille rebondit à 1,02, cerne de 2 px en marque et grossit la loupe à 1,15, sur le ressort morph', () => {
    const css = readFileSync(new URL('../styles/list-search-bar.css', import.meta.url), 'utf8');
    const focus = /\[data-search-box\]:focus-within\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(focus).toContain('scale: 1.02');
    expect(focus).toMatch(/box-shadow:\s*inset 0 0 0 2px var\(--color-ios-brand\)/);
    expect(/\[data-search-box\]:focus-within \[data-search-loupe\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? '').toContain('scale: 1.15');
    expect(css).toContain('var(--motion-morph-duration) var(--motion-morph)');
    expect(css).not.toMatch(/cubic-bezier\(|border-width/);
  });
});

describe('ListSearchBar — la bande des communautés entre et sort en glissé (#21704)', () => {
  test('au focus elle entre, au premier caractère elle sort en fondu puis se retire', async () => {
    const host = await mounter.mount(<Harness />);
    expect(host.querySelector('[data-search-communities-band]')).toBeNull();
    await act(async () => {
      input(host).focus();
    });
    const band = host.querySelector('[data-search-communities-band]');
    expect(band?.hasAttribute('data-leaving')).toBe(false);
    expect(band?.querySelector('[data-probe-communities]')).not.toBeNull();
    typeInto(input(host), 'a');
    await mounter.settle();
    const leaving = host.querySelector('[data-search-communities-band]');
    expect(leaving?.hasAttribute('data-leaving')).toBe(true);
    expect(leaving?.hasAttribute('inert')).toBe(true);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, LAYER_MOTION_MS + 30));
    });
    expect(host.querySelector('[data-search-communities-band]')).toBeNull();
  });

  test('la feuille n’anime que l’opacité et la translation, sur la glissée rise', () => {
    const css = readFileSync(new URL('../styles/list-search-bar.css', import.meta.url), 'utf8');
    expect(css).toContain('var(--motion-rise-duration) var(--motion-rise)');
    const frames = [...css.matchAll(/@keyframes [a-z-]+\s*\{([\s\S]*?)\n\}/g)].map((m) => m[1] ?? '').join('\n');
    expect(frames).not.toMatch(/height|width|top:|margin|padding/);
  });
});

describe('ListSearchBar — sous mouvement réduit, la barre ne bouge plus, elle fond (#21704)', () => {
  test('ni rebond de la boîte ni grossissement de la loupe, et l’effacement comme la bande n’entrent qu’en fondu', () => {
    const css = readFileSync(new URL('../styles/list-search-bar.css', import.meta.url), 'utf8');
    const reduced = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
    expect(reduced).toMatch(/\[data-search-box\]:focus-within[^{]*\{[^}]*scale:\s*none/);
    expect(reduced).toMatch(/\[data-search-loupe\][^{]*\{[^}]*scale:\s*none/);
    expect(reduced).toMatch(/\[data-search-clear\][^{]*\{[^}]*animation-name:\s*list-search-fade/);
    expect(reduced).toMatch(/\[data-search-communities-band\][^{]*\{[^}]*animation-name:\s*list-search-fade/);
    const fade = /@keyframes list-search-fade\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
    expect(fade).toContain('opacity');
    expect(fade).not.toContain('transform');
  });
});

describe('ListSearchBar — compacte au repos, une seule plaque qui s’agrandit au focus (#25393)', () => {
  const plate = (host: HTMLElement): HTMLElement => host.querySelector('[data-search-plate]') as HTMLElement;

  test('au repos, la plaque occupe la moitié de la largeur, centrée', async () => {
    const host = await mounter.mount(<Harness />);
    expect(plate(host).getAttribute('data-expanded')).toBe('false');
    expect(plate(host).style.width).toBe('50%');
    expect(plate(host).className).toContain('mx-auto');
  });

  test('au focus, elle prend toute la largeur', async () => {
    const host = await mounter.mount(<Harness />);
    await act(async () => {
      input(host).focus();
    });
    expect(plate(host).getAttribute('data-expanded')).toBe('true');
    expect(plate(host).style.width).toBe('100%');
  });

  test('une requête en cours la garde agrandie', async () => {
    const host = await mounter.mount(<Harness initial="ami" />);
    expect(plate(host).style.width).toBe('100%');
  });

  test('les communautés vivent DANS la plaque, au-dessus du champ : un seul verre', async () => {
    const host = await mounter.mount(<Harness />);
    await act(async () => {
      input(host).focus();
    });
    const band = host.querySelector('[data-search-communities-band]') as HTMLElement;
    expect(plate(host).contains(band)).toBe(true);
    const box = host.querySelector('[data-search-box]') as HTMLElement;
    expect(band.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(host.querySelectorAll('.glass-prominent')).toHaveLength(1);
    expect(plate(host).classList.contains('glass-prominent')).toBe(true);
    expect(band.className).not.toContain('absolute');
  });

  test('toutes les actions restent atteignables au repos : champ nommé et recherche globale de 44 px', async () => {
    const host = await mounter.mount(<Harness />);
    expect(input(host).getAttribute('aria-label')).not.toBeNull();
    expect(host.querySelector('a[aria-label="Recherche globale"]')?.className).toContain('size-11');
  });

  test('le morph s’ouvre en découpe depuis la capsule, jamais en largeur animée, et plus du tout sous mouvement réduit', () => {
    const css = readFileSync(new URL('../styles/list-search-bar.css', import.meta.url), 'utf8');
    expect(/\[data-search-plate\]\[data-expanded='true'\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? '').toContain('animation: list-search-plate-open var(--motion-morph-duration) var(--motion-morph)');
    const open = /@keyframes list-search-plate-open\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
    expect(open).toContain('clip-path: inset(0 25% round 22px)');
    expect(css).not.toMatch(/transition:\s*width/);
    const reduced = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
    expect(reduced).toMatch(/\[data-search-plate\][^{]*\{[^}]*animation:\s*none/);
  });
});
