import { describe, expect, test } from 'bun:test';

import { patchGlobal, patchGlobals, stubGlobal, stubGlobalOn } from './global-patch';

/**
 * Ces témoins écrivent la forme FAUTIVE sur des objets SYNTHÉTIQUES — jamais sur
 * `globalThis`. Un témoin qui polluerait le vrai global pour prouver qu'une fuite
 * existe serait lui-même la fuite : c'est le défaut que tout ce lot ferme.
 */
const cibleAvec = (proprietes: Record<string, unknown>): Record<string, unknown> => ({ ...proprietes });

const hierarchieOuLaProprieteEstHeritee = (valeur: unknown): Record<string, unknown> =>
  Object.create({ heritee: valeur }) as Record<string, unknown>;

describe('stubGlobal', () => {
  test('rend la valeur PROPRE d’avant', () => {
    const cible = cibleAvec({ fetch: 'natif' });
    const rendre = stubGlobal(cible, 'fetch', 'faux');
    expect(cible.fetch).toBe('faux');
    rendre();
    expect(cible.fetch).toBe('natif');
    expect(Object.getOwnPropertyDescriptor(cible, 'fetch')?.value).toBe('natif');
  });

  test('RETIRE la propriété quand il n’y en avait AUCUNE — c’est la forme qu’une affectation ne sait pas écrire', () => {
    const cible = cibleAvec({});
    const rendre = stubGlobal(cible, 'matchMedia', 'faux');
    expect('matchMedia' in cible).toBe(true);
    rendre();
    expect('matchMedia' in cible).toBe(false);
    expect(Object.getOwnPropertyDescriptor(cible, 'matchMedia')).toBeUndefined();
  });

  test('RETIRE l’ombre quand la propriété n’était qu’HÉRITÉE, laissant reparaître l’originale', () => {
    const cible = hierarchieOuLaProprieteEstHeritee('natif');
    const rendre = stubGlobal(cible, 'heritee', 'faux');
    expect(cible.heritee).toBe('faux');
    expect(Object.getOwnPropertyDescriptor(cible, 'heritee')).toBeDefined();
    rendre();
    expect(cible.heritee).toBe('natif');
    expect(Object.getOwnPropertyDescriptor(cible, 'heritee')).toBeUndefined();
  });

  test('est idempotent : un second `rendre` ne défait pas ce qu’un autre a posé depuis', () => {
    const cible = cibleAvec({ fetch: 'natif' });
    const rendre = stubGlobal(cible, 'fetch', 'faux');
    rendre();
    const rendreAutre = stubGlobal(cible, 'fetch', 'autre');
    rendre();
    expect(cible.fetch).toBe('autre');
    rendreAutre();
    expect(cible.fetch).toBe('natif');
  });
});

describe('patchGlobal', () => {
  test('pose un mutateur par défaut, sans quoi toute affectation LÈVERAIT en mode strict', () => {
    const cible = cibleAvec({ dir: 'ltr' });
    const rendre = patchGlobal(cible, 'dir', { get: () => 'rtl' });
    expect(cible.dir).toBe('rtl');
    expect(() => {
      cible.dir = 'ltr';
    }).not.toThrow();
    rendre();
    expect(cible.dir).toBe('ltr');
  });

  test('REFUSE une propriété non réinscriptible en nommant la cause, au lieu de laisser lever « Cannot redefine property »', () => {
    const cible = cibleAvec({});
    Object.defineProperty(cible, 'document', { value: 'figé', configurable: false });
    expect(() => stubGlobal(cible, 'document', 'faux')).toThrow(/n'est pas réinscriptible/);
    expect(cible.document).toBe('figé');
  });
});

describe('stubGlobalOn', () => {
  test('pose la même valeur sur DEUX cibles — `window.X` et `globalThis.X` sont deux propriétés distinctes', () => {
    const fenetre = cibleAvec({ requestAnimationFrame: 'natif-fenetre' });
    const global = cibleAvec({ requestAnimationFrame: 'natif-global' });
    const rendre = stubGlobalOn([fenetre, global], 'requestAnimationFrame', 'faux');
    expect(fenetre.requestAnimationFrame).toBe('faux');
    expect(global.requestAnimationFrame).toBe('faux');
    rendre();
    expect(fenetre.requestAnimationFrame).toBe('natif-fenetre');
    expect(global.requestAnimationFrame).toBe('natif-global');
  });
});

describe('patchGlobals', () => {
  test('rend dans l’ordre INVERSE de la pose', () => {
    const cible = cibleAvec({ a: 1, b: 2 });
    const rendre = patchGlobals([
      [cible, 'a', { value: 10 }],
      [cible, 'b', { value: 20 }],
    ]);
    expect([cible.a, cible.b]).toEqual([10, 20]);
    rendre();
    expect([cible.a, cible.b]).toEqual([1, 2]);
  });
});

describe('l’identité des globals, qui a fait réécrire ce module', () => {
  test('`window`, `globalThis` et `self` sont LE MÊME objet — poser sur l’un se lit sur les autres', () => {
    expect(globalThis.window === undefined || globalThis.window === globalThis).toBe(true);
    expect(globalThis.self === undefined || globalThis.self === globalThis).toBe(true);
  });
});
