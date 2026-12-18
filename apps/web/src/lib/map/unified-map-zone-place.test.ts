import { describe, expect, test } from 'bun:test';

import { ZONE_PANEL_WIDTH, zonePlaceName, zonePlacement, zoneSheetTitle } from './unified-map-zone';

/**
 * LE NOM D'UNE ZONE ET SA PLACE (#22714, miroir de `UnifiedMapPublicationCopy.zoneTitle(place:)` et de
 * `UnifiedMapLayout.zonePlacement(width:)` d'iOS) : la feuille porte le nom du lieu dès qu'il est servi, sinon son type
 * dominant ; sur grand écran elle devient un panneau de 360 à droite, seulement quand la carte garde elle-même 360 à
 * côté de la colonne latérale de 300. La bascule dépend de la PLACE LIBRE, jamais de l'appareil.
 */

describe('où s’ouvre une zone', () => {
  test('sous 700 de large, toujours une feuille : la colonne latérale n’existe pas', () => {
    expect(zonePlacement(390)).toBe('sheet');
    expect(zonePlacement(699)).toBe('sheet');
  });

  test('un panneau seulement quand la carte garde 360 à côté de la colonne (300) et du panneau (360)', () => {
    expect(ZONE_PANEL_WIDTH).toBe(360);
    expect(zonePlacement(1_019)).toBe('sheet');
    expect(zonePlacement(1_020)).toBe('panel');
    expect(zonePlacement(1_440)).toBe('panel');
  });

  test('une largeur illisible ne pose pas de panneau', () => {
    expect(zonePlacement(Number.NaN)).toBe('sheet');
  });
});

const served = (originCity: string | null) => ({ originCity });

describe('le nom du lieu', () => {
  test('la ville d’origine que la passerelle sert pour les publications de la zone', () => {
    expect(zonePlaceName([served('Lisbonne'), served(null)])).toBe('Lisbonne');
  });

  test('plusieurs villes servies : la plus représentée ; à égalité, la première servie', () => {
    expect(zonePlaceName([served('Porto'), served('Lisbonne'), served('Lisbonne')])).toBe('Lisbonne');
    expect(zonePlaceName([served('Porto'), served('Lisbonne')])).toBe('Porto');
  });

  test('aucune ville servie : aucun nom, jamais un nom inventé', () => {
    expect(zonePlaceName([served(null)])).toBeNull();
    expect(zonePlaceName([])).toBeNull();
    expect(zonePlaceName([served('   ')])).toBeNull();
  });
});

describe('le titre de la feuille', () => {
  test('nommée, la feuille porte le lieu, et dit son type dominant dessous', () => {
    expect(zoneSheetTitle({ place: 'Lisbonne', headline: { kind: 'mostly', of: 'REEL' } })).toEqual({ title: { kind: 'place', name: 'Lisbonne' }, subtitle: { kind: 'mostly', of: 'REEL' } });
  });

  test('sans nom, le type dominant devient le titre, et n’est pas redit dessous', () => {
    expect(zoneSheetTitle({ place: null, headline: { kind: 'mostly', of: 'STORY' } })).toEqual({ title: { kind: 'headline', headline: { kind: 'mostly', of: 'STORY' } }, subtitle: null });
  });

  test('sans nom ni type dominant : « Dans cette zone », et « zone mêlée » dessous', () => {
    expect(zoneSheetTitle({ place: null, headline: { kind: 'mixed' } })).toEqual({ title: { kind: 'zone' }, subtitle: { kind: 'mixed' } });
  });
});
