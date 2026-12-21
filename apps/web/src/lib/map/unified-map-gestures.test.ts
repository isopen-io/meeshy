import { describe, expect, test } from 'bun:test';

import { modeOfKey, railKeyTarget } from './unified-map-keys';
import { PULL_TRAVEL, pullCommits, pullOffset, pullProgress } from './unified-map-pull';

/**
 * LES GESTES ET LES TOUCHES DE LA CARTE UNIFIÉE (#22715, miroirs de `UnifiedMapPull` et `UnifiedMapKeys` d'iOS) — un
 * glissement suit le doigt et, relâché avant les trois quarts de sa course de 80, revient sans effet ; seul un geste
 * surtout vertical tire. Une touche choisit l'affichage, les flèches parcourent le rail.
 */

describe('un glissement qui suit le doigt', () => {
  test('la course est de 80 : le décalage suit le doigt vers le bas', () => {
    expect(PULL_TRAVEL).toBe(80);
    expect(pullOffset({ dx: 3, dy: 40 })).toBe(40);
  });

  test('vers le haut, ou surtout de côté, rien : un balayage horizontal appartient à la rangée de fiches', () => {
    expect(pullOffset({ dx: 0, dy: -40 })).toBe(0);
    expect(pullOffset({ dx: 50, dy: 40 })).toBe(0);
    expect(pullOffset({ dx: -40, dy: 40 })).toBe(0);
  });

  test('l’avancement va de 0 à 1 sur la course, borné', () => {
    expect(pullProgress(0)).toBe(0);
    expect(pullProgress(40)).toBe(0.5);
    expect(pullProgress(200)).toBe(1);
  });

  test('il ne valide qu’aux trois quarts : relâché avant, il revient sans effet', () => {
    expect(pullCommits(59)).toBe(false);
    expect(pullCommits(60)).toBe(true);
    expect(pullCommits(120)).toBe(true);
  });
});

describe('les touches', () => {
  test('1, 2 et 3 choisissent l’affichage : densité, épingles, liste ; les autres, rien', () => {
    expect(modeOfKey('1')).toBe('density');
    expect(modeOfKey('2')).toBe('pins');
    expect(modeOfKey('3')).toBe('list');
    expect(modeOfKey('4')).toBeNull();
    expect(modeOfKey('a')).toBeNull();
  });

  test('↓ et ↑ passent à l’entrée voisine du rail, Début et Fin à ses bouts ; en bout, il résiste', () => {
    expect(railKeyTarget({ index: 1, count: 4, key: 'ArrowDown' })).toBe(2);
    expect(railKeyTarget({ index: 1, count: 4, key: 'ArrowUp' })).toBe(0);
    expect(railKeyTarget({ index: 3, count: 4, key: 'ArrowDown' })).toBe(3);
    expect(railKeyTarget({ index: 0, count: 4, key: 'ArrowUp' })).toBe(0);
    expect(railKeyTarget({ index: 2, count: 4, key: 'Home' })).toBe(0);
    expect(railKeyTarget({ index: 0, count: 4, key: 'End' })).toBe(3);
  });

  test('une autre touche ne déplace rien', () => {
    expect(railKeyTarget({ index: 1, count: 4, key: 'Enter' })).toBeNull();
    expect(railKeyTarget({ index: 0, count: 0, key: 'ArrowDown' })).toBeNull();
  });
});
