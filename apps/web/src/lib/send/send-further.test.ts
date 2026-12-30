import { describe, expect, test } from 'bun:test';

import { further } from './send-further';
import type { SendRunSnapshot } from './send-sheet-run';

const at = (over: Partial<SendRunSnapshot> = {}): SendRunSnapshot => ({ statuses: {}, completed: {}, clientIds: {}, conversations: {}, uploads: {}, media: {}, ...over });

describe('deux onglets, un seul avancement (#8682, #26814)', () => {
  test('le plus avancé gagne, dans les deux sens', () => {
    const early = { snapshot: at({ completed: { a: 1 } }), revision: 1 };
    const late = { snapshot: at({ completed: { a: 2 } }), revision: 2 };
    expect(further(early, late)).toBe(late);
    expect(further(late, early)).toBe(late);
  });

  test('un fichier annulé à côté s’ajoute à ce qui a avancé, sans rien en effacer', () => {
    const ahead = { snapshot: at({ completed: { a: 2 }, withdrawn: [2] }), revision: 5 };
    const aside = { snapshot: at({ withdrawn: [0] }), revision: 3 };
    const both = { snapshot: at({ completed: { a: 2 }, withdrawn: [0, 2] }), revision: 5 };
    expect(further(ahead, aside)).toEqual(both);
    expect(further(aside, ahead)).toEqual(both);
  });

  test('un fichier déjà monté ne s’annule plus', () => {
    const ahead = { snapshot: at({ uploads: { '0,1': { attachmentIds: ['x', 'y'], firstMessageId: null } }, media: { '3': { postMediaId: 'p', fileUrl: 'u', mimeType: 'image/png' } } }), revision: 5 };
    expect(further(ahead, { snapshot: at({ withdrawn: [0, 3] }), revision: 4 })).toBe(ahead);
  });

  test('rien à apprendre : le même objet', () => {
    const held = { snapshot: at(), revision: 1 };
    expect(further(held, {})).toBe(held);
    expect(further({}, {})).toEqual({});
  });
});
