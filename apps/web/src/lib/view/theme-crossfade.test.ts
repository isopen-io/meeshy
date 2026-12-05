import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { crossfadeTheme } from './theme-crossfade';

beforeAll(() => {
  ensureHappyDomRegistered();
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const host = () => {
  const started: string[] = [];
  let finish: () => void = () => {};
  const transitionHost = {
    startViewTransition: (update: () => void) => {
      started.push(document.documentElement.getAttribute('data-theme-crossfade') ?? 'absent');
      update();
      return { finished: new Promise<void>((resolve) => (finish = resolve)) };
    },
  };
  return { transitionHost, started, finish: () => finish() };
};

const reduceMotion = (reduce: boolean) => {
  const original = window.matchMedia;
  window.matchMedia = ((query: string) => ({ matches: reduce && query.includes('reduce'), media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
  return () => {
    window.matchMedia = original;
  };
};

let restore: () => void = () => {};
afterEach(() => restore());

describe('crossfadeTheme — le changement de thème passe en fondu, jamais d’un coup', () => {
  test('le navigateur qui sait transitionner capte l’avant et l’après, marqué le temps du fondu', async () => {
    restore = reduceMotion(false);
    const { transitionHost, started, finish } = host();
    const applied: string[] = [];
    crossfadeTheme(() => applied.push('dark'), transitionHost);
    expect(started).toEqual(['']);
    expect(applied).toEqual(['dark']);
    finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(document.documentElement.hasAttribute('data-theme-crossfade')).toBe(false);
  });

  test('« Réduire les animations » applique le thème sans transition', () => {
    restore = reduceMotion(true);
    const { transitionHost, started } = host();
    const applied: string[] = [];
    crossfadeTheme(() => applied.push('dark'), transitionHost);
    expect(started).toEqual([]);
    expect(applied).toEqual(['dark']);
  });

  test('un navigateur sans transition de vue applique le thème tel quel', () => {
    restore = reduceMotion(false);
    const applied: string[] = [];
    crossfadeTheme(() => applied.push('dark'), {});
    expect(applied).toEqual(['dark']);
  });

  test('le fondu suit le jeton réduit des mouvements, et seulement pour ce changement', () => {
    const css = readFileSync(fileURLToPath(new URL('../../styles/theme-crossfade.css', import.meta.url)), 'utf8');
    expect(css).toMatch(/\[data-theme-crossfade\]::view-transition-old\(root\)/);
    expect(css).toMatch(/var\(--motion-reduced-duration\)/);
    expect(css).toMatch(/prefers-reduced-motion: no-preference/);
  });
});
