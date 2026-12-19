import { describe, expect, test } from 'bun:test';

import { createPillAnnouncementStore } from '@/lib/view/sync-pill-announcements';

import { announceSleepOnPill } from './sleep-pill';

/**
 * LE RÉVEIL SUR LA PASTILLE (#18740) — ni alarme ni rouge : se réveiller n'est pas une alerte. Une annonce par
 * personne : la suivante de la même personne remplace celle qui attend. La pastille ne range rien et ne persiste jamais.
 */

const T0 = 1_700_000_000_000;
const AWA = 'b'.repeat(24);

describe('le réveil sur la pastille', () => {
  test('se dit sur le ton neutre, avec le soleil levé', () => {
    const store = createPillAnnouncementStore();
    announceSleepOnPill({ store, userId: AWA, text: 'Awa : réveil à 7:05', now: T0 });
    expect(store.getState().queue).toEqual([{ id: `sleep:${AWA}:${T0}`, key: `sleep:${AWA}`, text: 'Awa : réveil à 7:05', tone: 'good', icon: { kind: 'sleep', awake: true }, at: T0 }]);
  });

  test('une seule annonce par personne', () => {
    const store = createPillAnnouncementStore();
    announceSleepOnPill({ store, userId: AWA, text: 'Awa : réveil à 7:05', now: T0 });
    announceSleepOnPill({ store, userId: AWA, text: 'Awa : réveil à 7:10', now: T0 + 1 });
    expect(store.getState().queue.map((entry) => entry.text)).toEqual(['Awa : réveil à 7:10']);
  });
});
