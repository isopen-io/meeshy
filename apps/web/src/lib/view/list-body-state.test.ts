import { describe, expect, test } from 'bun:test';

import { listBodyState, loadedListLabel } from './list-body-state';

describe('listBodyState — ce que la liste peint selon son cache et sa requête (#21704)', () => {
  test('cache vide, requête en vol : le squelette', () => {
    expect(listBodyState({ data: undefined, isError: false, isFetching: true })).toBe('loading');
  });

  test('cache vide, échec au repos : l’erreur et « Réessayer »', () => {
    expect(listBodyState({ data: undefined, isError: true, isFetching: false })).toBe('error');
  });

  test('cache vide, échec puis nouvelle tentative en vol : le squelette revient, comme iOS repasse en chargement', () => {
    expect(listBodyState({ data: undefined, isError: true, isFetching: true })).toBe('loading');
  });

  test('un cache présent se peint, même pendant un rafraîchissement qui échoue', () => {
    expect(listBodyState({ data: [], isError: true, isFetching: true })).toBe('ready');
    expect(listBodyState({ data: [], isError: false, isFetching: false })).toBe('ready');
  });
});

describe('loadedListLabel', () => {
  test('dit le compte, au singulier et au pluriel, et le vide en toutes lettres (#5791)', () => {
    expect(loadedListLabel(1, 'fr')).toBe('1 conversation');
    expect(loadedListLabel(30, 'fr')).toBe('30 conversations');
    expect(loadedListLabel(0, 'fr')).toBe('Aucune conversation pour l’instant.');
  });
});
