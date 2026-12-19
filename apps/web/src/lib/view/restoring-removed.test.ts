import { describe, expect, test } from 'bun:test';

import { restoringRemoved } from './restoring-removed';

type Row = { readonly id: string; readonly name: string };

const row = (id: string, name = id): Row => ({ id, name });
const idOf = (entry: Row) => entry.id;

describe('restoringRemoved — un refus défait le retrait, pas la relecture', () => {
  test('la ligne retirée revient à sa place d’avant', () => {
    const before = [row('a'), row('b'), row('c')];
    expect(restoringRemoved({ current: [row('a'), row('c')], before, removed: [row('b')], idOf }).map(idOf)).toEqual(['a', 'b', 'c']);
  });

  test('ce que la relecture a changé entre-temps reste', () => {
    const before = [row('a'), row('b')];
    const current = [row('a', 'renommé'), row('neuf')];
    expect(restoringRemoved({ current, before, removed: [row('b')], idOf })).toEqual([row('a', 'renommé'), row('b'), row('neuf')]);
  });

  test('une ligne que la relecture rend déjà n’est pas doublée', () => {
    const before = [row('a'), row('b')];
    expect(restoringRemoved({ current: [row('a'), row('b', 'relu')], before, removed: [row('b')], idOf })).toEqual([row('a'), row('b', 'relu')]);
  });

  test('plusieurs lignes retirées reviennent chacune à son rang', () => {
    const before = [row('ici'), row('x'), row('y')];
    expect(restoringRemoved({ current: [row('ici')], before, removed: [row('x'), row('y')], idOf }).map(idOf)).toEqual(['ici', 'x', 'y']);
  });

  test('une liste vidée par la relecture reçoit les lignes retirées', () => {
    expect(restoringRemoved({ current: undefined, before: [row('a')], removed: [row('a')], idOf }).map(idOf)).toEqual(['a']);
  });
});
