import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import type { IdentityResolver } from '@/lib/api/person-identities';
import { profileRepaintOfUserUpdated, repaintProfile } from '@/lib/api/my-portrait';

import { applyUserIdentityUpdated } from './identity-updated';
import { createKnownPeopleStore, type ObservedPerson } from './known-people-store';

/**
 * #23314 — UN COMPTE PURGÉ DISPARAÎT DES LISTES DÉJÀ EN CACHE.
 *
 * La passerelle n'annonçait RIEN à la fin de la grâce : le nom et la photo d'un
 * compte effacé restaient dans les listes déjà en cache des autres — une copie
 * de donnée personnelle (RGPD art. 17) que seule une relecture complète
 * finissait par chasser, et jamais pour une conversation que le delta ne
 * resert pas (`Conversation.updatedAt`).
 *
 * Elle annonce désormais la pierre tombale sur les DEUX canaux que ce client lit
 * déjà — aucun événement neuf, donc rien à livrer ici. Les charges ci-dessous
 * sont celles que `accountPurgeIdentityAnnounce.ts` émet, champ pour champ ;
 * c'est le PIXEL de ce lot, et ce fichier le garde.
 */

const PURGED = '65f0c0ffee0000000000dead';
const RING = { id: 'cadres-illustres/cercle-runique', kind: 'ring' } as unknown as NonNullable<ObservedPerson['ring']>;

/** La charge de `user:updated`, telle que l'annonce la lit sur la ligne anonymisée. */
const TOMBSTONE_UPDATED = {
  userId: PURGED,
  changes: {
    username: `compte-supprime-${PURGED}`,
    displayName: null,
    firstName: 'Compte',
    lastName: 'supprimé',
    avatar: null,
    banner: null,
    profileAccentColor: null,
  },
};

const seeded = () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(['conversations'], [
    {
      id: 'conv-1',
      type: 'direct',
      participants: [
        {
          id: 'p-purged',
          userId: PURGED,
          displayName: 'Talkie Deux',
          avatar: 'https://cdn/avatar.webp',
          profileDecor: { avatarRing: RING, banner: 'https://cdn/decor-banner.webp' },
          user: { id: PURGED, username: 'talkiedeux', displayName: 'Talkie Deux', avatar: 'https://cdn/avatar.webp', banner: 'https://cdn/banner.webp' },
        },
      ],
    },
  ]);
  return queryClient;
};

type Row = { readonly participants: readonly Record<string, unknown>[] };

const participantOf = (queryClient: QueryClient) =>
  (queryClient.getQueryData<readonly Row[]>(['conversations']) ?? [])[0]?.participants[0] ?? {};

describe('un compte purgé quitte les listes déjà en cache (#23314)', () => {
  test('`user:updated` retire son nom et sa photo, de la ligne de participant comme du compte lié', () => {
    const queryClient = seeded();

    const repaint = profileRepaintOfUserUpdated(TOMBSTONE_UPDATED);
    expect(repaint).not.toBeNull();
    repaintProfile(queryClient, repaint!);

    const participant = participantOf(queryClient);
    expect(participant['displayName']).toBe('Compte supprimé');
    expect(participant['avatar']).toBeNull();
    expect(participant['user']).toEqual({
      id: PURGED,
      username: `compte-supprime-${PURGED}`,
      displayName: null,
      avatar: null,
      banner: null,
    });
  });

  test('`user:identity-updated` retire le contour qu\'il équipait, et garde la bannière du décor', async () => {
    const queryClient = seeded();
    const store = createKnownPeopleStore();
    const resolver: IdentityResolver = {
      resolve: async () => {
        store.remember([{ id: PURGED, username: `compte-supprime-${PURGED}`, displayName: null, avatar: null, ring: null, identityVersion: 'tombstone' }]);
        return null;
      },
    };

    expect(await applyUserIdentityUpdated({ queryClient, store, resolver }, { userId: PURGED, identityVersion: 'tombstone' })).toBe(true);

    const participant = participantOf(queryClient);
    expect(participant['profileDecor']).toEqual({ avatarRing: null, banner: 'https://cdn/decor-banner.webp' });
    expect(participant['avatar']).toBeNull();
  });
});
