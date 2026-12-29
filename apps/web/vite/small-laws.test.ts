import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { isSharedSmallLaw, isSmallLaw, SHARED_SMALL_LAWS, SMALL_LAWS } from './small-laws';

const lib = new URL('../src/lib', import.meta.url).pathname;
const sourceOf = (law: string): string => join(lib, `${law}.ts`);
const code = (law: string): string => readFileSync(sourceOf(law), 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');

describe('les lois minuscules partagent un seul morceau (#26091)', () => {
  test('chaque loi nommée existe encore', () => {
    expect(SMALL_LAWS.filter((law) => !existsSync(sourceOf(law)))).toEqual([]);
    expect(SMALL_LAWS.length).toBeGreaterThan(30);
    expect(new Set(SMALL_LAWS).size).toBe(SMALL_LAWS.length);
  });

  test('aucune n’importe de valeur : elle entraînerait ses dépendances dans le morceau', () => {
    const imports = /^\s*(?:import(?!\s+type\b)|export\b(?!\s+type\b)[^;=(]*\bfrom\b)|\bimport\s*\(/m;
    expect(SMALL_LAWS.filter((law) => imports.test(code(law)))).toEqual([]);
  });

  test('une loi est petite : son code, sans commentaire, tient en 2 Ko', () => {
    expect(SMALL_LAWS.filter((law) => statSync(sourceOf(law)).size > 0 && code(law).length > 2048)).toEqual([]);
  });

  test('le groupe se reconnaît au chemin entier, jamais au seul nom de fichier', () => {
    const law = SMALL_LAWS[0] ?? '';
    expect(isSmallLaw(`/depot/apps/web/src/lib/${law}.ts`)).toBe(true);
    expect(isSmallLaw(`/depot/apps/web/src/lib/autre/${law}.ts`)).toBe(false);
    expect(isSmallLaw('/depot/node_modules/preact/dist/preact.module.js')).toBe(false);
  });

  test('celles du paquet partagé existent, n’importent rien, et se reconnaissent au chemin entier', () => {
    const shared = new URL('../../../packages/shared/dist/', import.meta.url).pathname;
    const read = (law: string): string => readFileSync(join(shared, `${law}.js`), 'utf8');
    expect(SHARED_SMALL_LAWS.length).toBeGreaterThan(20);
    expect(SHARED_SMALL_LAWS.filter((law) => /^\s*(?:import\b|export\b[^;=(]*\bfrom\b)/m.test(read(law)))).toEqual([]);
    expect(isSharedSmallLaw('/depot/packages/shared/dist/types/post.js')).toBe(true);
    expect(isSharedSmallLaw('/depot/packages/shared/dist/types/autre-post.js')).toBe(false);
  });
});
