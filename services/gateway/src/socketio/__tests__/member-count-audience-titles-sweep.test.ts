/**
 * #23832 — tout fichier qui appelle le fanout d'effectif nomme les deux titres
 * qui ouvrent l'effectif ENTIER.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';

import {
  sweepFanoutCallers,
  callersMissingTitles,
  FROZEN_CALLERS_MISSING_TITLES,
  FROZEN_CALLERS_READING_EVERY_ACCOUNT,
} from './member-count-audience-titles-sweep';

describe('#23832 — les titres qui ouvrent l’effectif entier, chez chaque appelant du fanout', () => {
  // UN BALAYAGE QUI NE TROUVE RIEN EST VERT. Le témoin de non-vacuité porte sur
  // la POPULATION cherchée — des appelants du fanout — et pas sur le volume de
  // fichiers lus, qui serait vrai et sans rapport.
  it('le balayage trouve bien les appelants du fanout', () => {
    const callers = sweepFanoutCallers();
    expect(callers.length).toBeGreaterThanOrEqual(9);
    expect(callers.map((c) => c.file)).toEqual(
      expect.arrayContaining([
        'routes/conversations/guest-sessions.ts',
        'routes/conversations/leave.ts',
        'routes/conversations/participant-removal.ts',
        'services/conversations/ensureGlobalConversationMembership.ts',
      ]),
    );
  });

  it('aucun appelant n’ignore les deux titres, et l’inventaire gelé reste VIDE', () => {
    expect(callersMissingTitles().map((c) => c.file)).toEqual([...FROZEN_CALLERS_MISSING_TITLES]);
    expect(FROZEN_CALLERS_MISSING_TITLES).toEqual([]);
  });

  // Les deux titres se cherchent SÉPARÉMENT : la mutation qui n'a retiré que
  // `user.role` de `guest-sessions.ts` a montré qu'un seul des deux manquant
  // suffit à plafonner un MODERATOR, sans toucher un admin de conversation.
  it('les deux titres sont exigés séparément, pas comme un bloc', () => {
    const callers = sweepFanoutCallers();
    expect(callers.every((c) => c.namesConversationTitle)).toBe(true);
    expect(callers.every((c) => c.namesPlatformTitle)).toBe(true);
  });

  // Demandé par la relation `user`, le rôle de plateforme coûtait 1,1 s dans un groupe de 5 000 membres :
  // l'équipe se lit une fois, `withPlatformTitles` la répartit.
  it('aucun nouvel appelant ne charge le compte de chaque membre pour en lire le rôle (#26473)', () => {
    expect(sweepFanoutCallers().filter((c) => c.readsEveryAccount).map((c) => c.file)).toEqual([...FROZEN_CALLERS_READING_EVERY_ACCOUNT]);
  });
});
