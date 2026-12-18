import { describe, expect, test } from 'bun:test';

import { parseCatalogueWebpArgs, selected, unmatchedSelection } from './cli-args';

const DEFAULTS = { store: '/magasin', index: '/index.json' };

describe('parseCatalogueWebpArgs — la ligne de commande du rendu, refusée plutôt que devinée', () => {
  test('sans argument : tout le catalogue, au magasin et à l’index du dépôt, quatre ouvriers', () => {
    expect(parseCatalogueWebpArgs([], DEFAULTS)).toEqual({ ok: true, options: { only: null, ids: null, check: false, dry: false, workers: 4, store: '/magasin', index: '/index.json' } });
  });

  test('chaque option se lit, et les noms de `--ids` perdent leurs espaces', () => {
    expect(parseCatalogueWebpArgs(['--only', 'fait-main', '--ids', 'a, b', '--check', '--workers', '6', '--store', '/x', '--index', '/x.json'], DEFAULTS)).toEqual({
      ok: true,
      options: { only: 'fait-main', ids: ['a', 'b'], check: true, dry: false, workers: 6, store: '/x', index: '/x.json' },
    });
  });

  test('une option inconnue est refusée : une faute de frappe ne rend pas tout le catalogue', () => {
    expect(parseCatalogueWebpArgs(['--onyl', 'fait-main'], DEFAULTS)).toEqual({ ok: false, error: 'option inconnue : --onyl' });
    expect(parseCatalogueWebpArgs(['--only=fait-main'], DEFAULTS)).toEqual({ ok: false, error: 'option inconnue : --only=fait-main' });
  });

  test('une option sans sa valeur est refusée : `--index` oublié n’écrit pas dans l’index du dépôt', () => {
    expect(parseCatalogueWebpArgs(['--store', '/x', '--index'], DEFAULTS)).toEqual({ ok: false, error: '--index : une valeur attendue' });
    expect(parseCatalogueWebpArgs(['--index', '--check'], DEFAULTS)).toEqual({ ok: false, error: '--index : une valeur attendue' });
  });

  test('un nombre d’ouvriers qui n’est pas un entier positif est refusé', () => {
    expect(parseCatalogueWebpArgs(['--workers', '0'], DEFAULTS)).toEqual({ ok: false, error: '--workers : un entier positif' });
    expect(parseCatalogueWebpArgs(['--workers', 'x'], DEFAULTS)).toEqual({ ok: false, error: '--workers : un entier positif' });
  });

  test('une sélection vide est refusée', () => {
    expect(parseCatalogueWebpArgs(['--ids', ' , '], DEFAULTS)).toEqual({ ok: false, error: '--ids : au moins un nom attendu' });
  });
});

describe('unmatchedSelection — ce que la sélection demandait et qu’aucun dessin ne porte', () => {
  const sources = [
    { folder: 'fait-main', name: 'a' },
    { folder: 'moqueurs', name: 'b' },
    { folder: 'moqueurs/en', name: 'b' },
  ];

  test('une sélection qui trouve ses dessins ne manque de rien', () => {
    expect(unmatchedSelection(sources, { only: 'moqueurs', ids: ['b'] })).toEqual([]);
    expect(unmatchedSelection(sources, { only: null, ids: null })).toEqual([]);
  });

  test('un dossier prend ses variantes de langue ; des noms ne prennent que les leurs', () => {
    expect(sources.filter(selected({ only: 'moqueurs', ids: null }))).toEqual([sources[1], sources[2]]);
    expect(sources.filter(selected({ only: null, ids: ['a'] }))).toEqual([sources[0]]);
    expect(sources.filter(selected({ only: 'moqueurs/en', ids: ['b'] }))).toEqual([sources[2]]);
  });

  test('un dossier sans dessin, ou un nom qu’aucun dessin du dossier ne porte, se nomme', () => {
    expect(unmatchedSelection(sources, { only: 'fait-mian', ids: null })).toEqual(['--only fait-mian']);
    expect(unmatchedSelection(sources, { only: 'fait-main', ids: ['a', 'b'] })).toEqual(['--ids b']);
  });
});
