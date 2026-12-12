/**
 * LA FENÊTRE BRUTE D'UNE LECTURE PAR CURSEUR — ses trois réponses, et la coupe
 * qui garde les deux tableaux alignés (#22315).
 *
 * Les témoins de bout en bout vivent sur la route réelle
 * (`messages-cursor-has-more-raw-read.test.ts`) ; ceux-ci gardent les deux
 * propriétés que le module DÉCIDE et qu'une route ne peut pas montrer
 * directement : que la sonde n'entre pas dans la fenêtre, et que la coupe
 * s'applique aux DEUX tableaux au même index.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';

import { cursorRawWindow, keepOnlyWindowRows } from '../cursorRawWindow';

const rows = (...ids: readonly string[]) => ids.map((id) => ({ id }));

describe('cursorRawWindow — ce que la lecture a vraiment lu (#22315)', () => {
  it('compte les lignes LUES, borne la fenêtre à `limit`, et nomme son dernier rang', () => {
    const window = cursorRawWindow(rows('a', 'b', 'c'), 2);

    expect(window.rawRowCount).toBe(3);
    expect([...window.windowIds]).toEqual(['a', 'b']);
    // Le dernier rang de la FENÊTRE — pas la sonde `c`, qui borne la page
    // SUIVANTE et ne la commence pas.
    expect(window.windowLastId).toBe('b');
  });

  it('une lecture non pleine : la fenêtre est tout ce qui a été lu', () => {
    const window = cursorRawWindow(rows('a', 'b'), 2);

    expect(window.rawRowCount).toBe(2);
    expect(window.windowLastId).toBe('b');
  });

  it('une lecture VIDE n’a pas de dernier rang — et ne prétend pas en avoir un', () => {
    const window = cursorRawWindow([], 2);

    expect(window.rawRowCount).toBe(0);
    expect([...window.windowIds]).toEqual([]);
    expect(window.windowLastId).toBeNull();
  });
});

describe('keepOnlyWindowRows — la sonde ne se sert pas, et les deux tableaux restent alignés', () => {
  it('retire la SONDE, que le tableau ait été réduit ou non', () => {
    const window = cursorRawWindow(rows('a', 'b', 'c'), 2);
    // `a` a été retiré pour ce lecteur : la sonde `c` a pris sa place, et une
    // coupe par POSITION l'aurait servie.
    const servis = rows('b', 'c');
    const projection = [{ id: 'b' }, { id: 'c' }];

    keepOnlyWindowRows(window, servis, projection);

    expect(servis.map((r) => r.id)).toEqual(['b']);
    expect(projection).toEqual([{ id: 'b' }]);
  });

  it('coupe les DEUX tableaux au même index — en couper un seul a déjà expédié la sonde au client', () => {
    const window = cursorRawWindow(rows('a', 'b', 'c'), 2);
    const servis = rows('a', 'b', 'c');
    const projection = [{ vu: 'a' }, { vu: 'b' }, { vu: 'c' }];

    keepOnlyWindowRows(window, servis, projection);

    expect(servis.map((r) => r.id)).toEqual(['a', 'b']);
    expect(projection).toEqual([{ vu: 'a' }, { vu: 'b' }]);
  });

  it('ne touche à rien quand tout appartient à la fenêtre', () => {
    const window = cursorRawWindow(rows('a', 'b'), 2);
    const servis = rows('a', 'b');

    keepOnlyWindowRows(window, servis, [1, 2]);

    expect(servis.map((r) => r.id)).toEqual(['a', 'b']);
  });
});
