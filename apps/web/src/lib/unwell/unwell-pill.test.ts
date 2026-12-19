import { describe, expect, test } from 'bun:test';

import { createPillAnnouncementStore } from '@/lib/view/sync-pill-announcements';

import { announceUnwellOnPill } from './unwell-pill';

/**
 * « JE NE ME SENS PAS BIEN » SUR LA PASTILLE (#18749) — l'annonce se dit en avertissement, avec la main tendue ; une
 * annonce de la même personne remplace celle qui attend. La pastille ne range rien et ne persiste jamais.
 */

const T0 = 1_700_000_000_000;
const AWA = 'b'.repeat(24);

describe('l’annonce sur la pastille', () => {
  test('« Awa ne se sent pas bien », en avertissement', () => {
    const store = createPillAnnouncementStore();
    announceUnwellOnPill({ store, userId: AWA, text: 'Awa ne se sent pas bien', now: T0 });
    expect(store.getState().queue).toEqual([{ id: `unwell:${AWA}:${T0}`, key: `unwell:${AWA}`, text: 'Awa ne se sent pas bien', tone: 'warn', icon: { kind: 'unwell' }, at: T0 }]);
  });

  test('la même personne remplace l’annonce qui attend', () => {
    const store = createPillAnnouncementStore();
    announceUnwellOnPill({ store, userId: AWA, text: 'un', now: T0 });
    announceUnwellOnPill({ store, userId: AWA, text: 'deux', now: T0 + 1 });
    expect(store.getState().queue.map((entry) => entry.text)).toEqual(['deux']);
  });
});
