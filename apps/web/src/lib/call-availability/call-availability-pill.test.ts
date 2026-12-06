import { describe, expect, test } from 'bun:test';

import { createPillAnnouncementStore } from '@/lib/view/sync-pill-announcements';

import { announceCallAvailabilityOnPill } from './call-availability-pill';

/**
 * « DISPO POUR UN APPEL » SUR LA PASTILLE (#18743) — l'annonce se dit sur un ton positif, avec le téléphone ; une annonce
 * de la même personne remplace celle qui attend. La pastille ne range rien et ne persiste jamais.
 */

const T0 = 1_700_000_000_000;
const AWA = 'b'.repeat(24);

describe('l’annonce sur la pastille', () => {
  test('« Awa est dispo pour un appel », sur un ton positif', () => {
    const store = createPillAnnouncementStore();
    announceCallAvailabilityOnPill({ store, userId: AWA, text: 'Awa est dispo pour un appel', now: T0 });
    expect(store.getState().queue).toEqual([
      { id: `call-availability:${AWA}:${T0}`, key: `call-availability:${AWA}`, text: 'Awa est dispo pour un appel', tone: 'good', icon: { kind: 'callAvailability' }, at: T0 },
    ]);
  });

  test('la même personne remplace l’annonce qui attend', () => {
    const store = createPillAnnouncementStore();
    announceCallAvailabilityOnPill({ store, userId: AWA, text: 'un', now: T0 });
    announceCallAvailabilityOnPill({ store, userId: AWA, text: 'deux', now: T0 + 1 });
    expect(store.getState().queue.map((entry) => entry.text)).toEqual(['deux']);
  });
});
