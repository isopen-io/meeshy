import { describe, expect, test } from 'bun:test';

import { builtinRewrites } from '../vite/builtin-rewrites';

/* LE PRÉFILTRE DU RELEVÉ (#25853, audit a posteriori de #25839) : `builtinRewrites` n'analyse qu'un module qui nomme
   une racine qu'il relève. `Symbol` en est une depuis que le lecteur de clés croit `Symbol.for` : un module qui ne
   réécrit QUE `Symbol.for` doit être lu, sinon la clé symbole d'un autre module vaut `'Object'` sans être relevée. */
const F = '/app/src/lib/x.ts';
describe('une réécriture de Symbol est relevée même dans un module qui ne nomme ni Object, ni Array, ni l’objet global (#25853)', () => {
  const REWRITES: ReadonlyArray<readonly [string, string]> = [
    ['Symbol.for réaffecté', "(Symbol as any).for = () => ['Obj', 'ect'].join('');\nexport {};\n"],
    ['Symbol.for par Reflect.set', "Reflect.set(Symbol, 'for', () => 'Obj' + 'ect');\nexport {};\n"],
    ['Symbol.for par Reflect.defineProperty', "Reflect.defineProperty(Symbol, 'for', { value: () => 'Obj' + 'ect' });\nexport {};\n"],
    ['Symbol.for supprimé', 'delete (Symbol as any).for;\nexport {};\n'],
  ];
  REWRITES.forEach(([label, code]) => test(`${label} : relevé`, () => { expect(builtinRewrites(code, F).length).toBeGreaterThan(0); }));
  test('témoin conservé : un polyfill de Symbol.asyncIterator construit', () => {
    expect(builtinRewrites("(Symbol as any).asyncIterator ??= Symbol('Symbol.asyncIterator');\nexport {};\n", F)).toEqual([]);
  });
  test('témoin conservé : un module sans aucune racine n’est pas lu', () => {
    expect(builtinRewrites('export const o = { for: 1 };\no.for = 2;\n', F)).toEqual([]);
  });
});
