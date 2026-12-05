import { describe, expect, test } from 'bun:test';

import { createPillAnnouncementStore } from '@/lib/view/sync-pill-announcements';

import { announceSosOnPill } from './sos-pill';

/**
 * LE SOS SUR LA PASTILLE (#14148) — le départ se dit en rouge, la fin rassure ; une annonce de la même personne
 * remplace celle qui attend. La pastille ne range rien et ne persiste jamais.
 */

const T0 = 1_700_000_000_000;
const AWA = 'b'.repeat(24);

describe('le SOS sur la pastille', () => {
  test('le départ se dit en rouge', () => {
    const store = createPillAnnouncementStore();
    announceSosOnPill({ store, userId: AWA, text: 'Awa a lancé un SOS', kind: 'started', now: T0 });
    expect(store.getState().queue).toEqual([{ id: `sos:${AWA}:started:${T0}`, key: `sos:${AWA}`, text: 'Awa a lancé un SOS', tone: 'alert', icon: { kind: 'sos', ended: false }, at: T0 }]);
  });

  test('la fin remplace le départ qui attend, et rassure', () => {
    const store = createPillAnnouncementStore();
    announceSosOnPill({ store, userId: AWA, text: 'Awa a lancé un SOS', kind: 'started', now: T0 });
    announceSosOnPill({ store, userId: AWA, text: 'Awa a terminé son SOS', kind: 'ended', now: T0 + 1 });
    expect(store.getState().queue.map((entry) => [entry.text, entry.tone, entry.icon])).toEqual([['Awa a terminé son SOS', 'good', { kind: 'sos', ended: true }]]);
  });
});
