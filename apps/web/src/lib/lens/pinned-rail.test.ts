import { describe, expect, test } from 'bun:test';

import { resolveOutOfView } from '@/lib/view/out-of-view';
import {
  PINNED_BAND_HEIGHT,
  PINNED_BAND_INSET,
  PINNED_BAND_INSET_VAR,
  PINNED_RAIL_RELEASE_RATIO,
  PINNED_RAIL_REVEAL_RATIO,
  pinnedBandHeight,
  pinnedBandInset,
  pinnedBandReveals,
} from './pinned-rail';

describe('pinned-rail — révélé quand le grand rail est SORTI, relâché à un quart', () => {
  test('la révélation attend que le grand rail soit ENTIÈREMENT hors champ', () => {
    expect(PINNED_RAIL_REVEAL_RATIO).toBe(0);
  });

  test('le relâchement est un seuil réel, entre les deux bornes', () => {
    expect(PINNED_RAIL_RELEASE_RATIO).toBeGreaterThan(0);
    expect(PINNED_RAIL_RELEASE_RATIO).toBeLessThan(1);
  });

  test('composées, ces deux valeurs reproduisent exactement les cas de `resolveOutOfView`', () => {
    const withPinnedRailThresholds = (pinned: boolean, visibleRatio: number) =>
      resolveOutOfView({
        pinned,
        visibleRatio,
        revealRatio: PINNED_RAIL_REVEAL_RATIO,
        releaseRatio: PINNED_RAIL_RELEASE_RATIO,
      });

    expect(withPinnedRailThresholds(false, 0)).toBe(true);
    expect(withPinnedRailThresholds(false, 0.1)).toBe(false);
    expect(withPinnedRailThresholds(true, 0.2)).toBe(true);
    expect(withPinnedRailThresholds(true, 0.25)).toBe(false);
    expect(withPinnedRailThresholds(true, 1)).toBe(false);
  });
});

/**
 * **LA BANDE A SA RANGÉE, SOUS CELLE DU TITRE** (#24573, directive porteur du
 * 2026-12-18) — la rangée d'en-tête ne cède plus rien ; c'est le rail qui se
 * réduit, dans une bande de `pinnedBandHeight` (48) collée sous elle. Tout ce
 * qui se colle sous l'en-tête lit cette hauteur par UNE variable, que l'écran
 * pose depuis la loi : jamais un 48 recopié.
 */
describe('pinned-rail — la bande épinglée a sa rangée, et le chrome collant la compte (#24573)', () => {
  test('la bande mesure `pinnedBandHeight` d’iOS', () => {
    expect(PINNED_BAND_HEIGHT).toBe(48);
  });

  test('révélée, le retrait vaut la hauteur de la bande ; au repos, zéro', () => {
    expect(pinnedBandInset(true)).toEqual({ [PINNED_BAND_INSET_VAR]: `${PINNED_BAND_HEIGHT}px` });
    expect(pinnedBandInset(false)).toEqual({ [PINNED_BAND_INSET_VAR]: '0px' });
    expect(pinnedBandInset(true, true)).toEqual({ [PINNED_BAND_INSET_VAR]: `${pinnedBandHeight(true)}px` });
    expect(pinnedBandInset(false, true)).toEqual({ [PINNED_BAND_INSET_VAR]: '0px' });
  });

  test('la lecture porte son repli : hors d’un écran qui pose la variable, rien ne se décale', () => {
    expect(PINNED_BAND_INSET).toBe(`var(${PINNED_BAND_INSET_VAR}, 0px)`);
  });
});

/**
 * **UNE BANDE SANS ANNEAU NE SE RÉVÈLE PAS** (#24573). La bande compacte ne
 * porte pas ma cellule (#6150) : quand personne n'a publié, elle n'a rien à
 * peindre. Mesuré avant cette loi : une rangée opaque VIDE de 48 px sous
 * l'en-tête, et les en-têtes de section comme les disques flottants repoussés
 * d'autant.
 */
describe('pinned-rail — une bande sans anneau ne se révèle pas (#24573)', () => {
  test('grand rail sorti et au moins un anneau : la bande se révèle', () => {
    expect(pinnedBandReveals({ railOutOfView: true, ringCount: 1 })).toBe(true);
    expect(pinnedBandReveals({ railOutOfView: true, ringCount: 6 })).toBe(true);
  });

  test('grand rail sorti sans aucun anneau : ni rangée vide, ni retrait', () => {
    expect(pinnedBandReveals({ railOutOfView: true, ringCount: 0 })).toBe(false);
  });

  test('grand rail encore à l’écran : rien ne se révèle, quel que soit le nombre d’anneaux', () => {
    expect(pinnedBandReveals({ railOutOfView: false, ringCount: 0 })).toBe(false);
    expect(pinnedBandReveals({ railOutOfView: false, ringCount: 4 })).toBe(false);
  });
});
