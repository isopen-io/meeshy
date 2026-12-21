import { describe, expect, test } from 'bun:test';

import { SECTION_RAIL_ALL, sectionRailOf, showsAllOnlyContent } from './section-rail';

/** Le rail de sections de la vue Amis (#22495, G1), iso `MeeshySectionRail` iOS. */

type Section = 'received' | 'friends' | 'suggestions';
const ALL3: readonly Section[] = ['received', 'friends', 'suggestions'];

describe('le rail', () => {
  test('trois sections pleines : « Tout » en tête puis une puce par section, dans l’ordre de la liste', () => {
    expect(sectionRailOf({ filled: ALL3, requested: 'friends', searching: false }).items).toEqual([SECTION_RAIL_ALL, 'received', 'friends', 'suggestions']);
  });

  test('la vue s’ouvre sur la puce demandée — « Amis » — et ne dessine que sa section', () => {
    const rail = sectionRailOf({ filled: ALL3, requested: 'friends', searching: false });
    expect(rail.selection).toBe('friends');
    expect(rail.visible).toEqual(['friends']);
    expect(showsAllOnlyContent(rail)).toBe(false);
  });

  test('« Tout » dessine toutes les sections, et ce qui n’appartient à aucune', () => {
    const rail = sectionRailOf({ filled: ALL3, requested: SECTION_RAIL_ALL, searching: false });
    expect(rail.visible).toEqual(ALL3);
    expect(showsAllOnlyContent(rail)).toBe(true);
  });

  test('moins de trois sections : pas de rail, tout se dessine', () => {
    const rail = sectionRailOf({ filled: ['friends', 'suggestions'], requested: 'friends', searching: false });
    expect(rail.items).toEqual([]);
    expect(rail.selection).toBe(SECTION_RAIL_ALL);
    expect(rail.visible).toEqual(['friends', 'suggestions']);
  });

  test('une puce dont la section s’est vidée rend « Tout »', () => {
    const rail = sectionRailOf({ filled: ['received', 'friends', 'suggestions'].filter((s) => s !== 'received') as Section[], requested: 'received', searching: false });
    expect(rail.selection).toBe(SECTION_RAIL_ALL);
  });

  test('pendant une recherche, le rail sort', () => {
    expect(sectionRailOf({ filled: ALL3, requested: 'friends', searching: true }).items).toEqual([]);
  });

  test('une section donnée deux fois n’a qu’une puce', () => {
    expect(sectionRailOf({ filled: ['received', 'received', 'friends', 'suggestions'], requested: SECTION_RAIL_ALL, searching: false }).items).toEqual([SECTION_RAIL_ALL, 'received', 'friends', 'suggestions']);
  });
});
