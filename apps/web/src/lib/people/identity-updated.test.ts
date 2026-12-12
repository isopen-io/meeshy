import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import type { IdentityResolver } from '@/lib/api/person-identities';

import { applyUserIdentityUpdated, identityRefOfUserIdentityUpdated } from './identity-updated';
import { createKnownPeopleStore, type ObservedPerson } from './known-people-store';

const RING = { id: 'cadres-illustres/cercle-runique', kind: 'ring' } as unknown as NonNullable<ObservedPerson['ring']>;
const PEER = '65f0c0ffee0000000000a11c';

function harness(options: { readonly served?: readonly ObservedPerson[]; readonly failing?: boolean } = {}) {
  const store = createKnownPeopleStore();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const asked: readonly string[][] = [];
  const resolver: IdentityResolver = {
    resolve: async (refs) => {
      (asked as string[][]).push(store.idsNeedingIdentity(refs) as string[]);
      if (options.failing === true) return { ok: false, status: 429, error: 'budget' };
      store.remember(options.served ?? []);
      return null;
    },
  };
  return { store, queryClient, resolver, asked };
}

const row = (participant: Record<string, unknown>) => [
  { id: 'conv-1', type: 'direct', participants: [participant] },
];

describe("user:identity-updated sur le web (#23311)", () => {
  test('ne lit une référence que lorsque la charge nomme les DEUX champs', () => {
    expect(identityRefOfUserIdentityUpdated({ userId: PEER, identityVersion: 'v2' })).toEqual({ id: PEER, identityVersion: 'v2' });
    expect(identityRefOfUserIdentityUpdated({ userId: PEER })).toBeNull();
    expect(identityRefOfUserIdentityUpdated({ identityVersion: 'v2' })).toBeNull();
    expect(identityRefOfUserIdentityUpdated({ userId: '', identityVersion: 'v2' })).toBeNull();
    expect(identityRefOfUserIdentityUpdated('v2')).toBeNull();
    expect(identityRefOfUserIdentityUpdated(null)).toBeNull();
  });

  test("ÉQUIPE un contour sur une rangée qui n'en portait aucun — la case est créée", async () => {
    const h = harness({ served: [{ id: PEER, username: 'talkiedeux', displayName: 'Talkie Deux', avatar: null, ring: RING, identityVersion: 'v2' }] });
    h.queryClient.setQueryData(['conversations'], row({ userId: PEER, displayName: 'Talkie Deux', avatar: null }));

    expect(await applyUserIdentityUpdated(h, { userId: PEER, identityVersion: 'v2' })).toBe(true);

    const [conversation] = h.queryClient.getQueryData<readonly { readonly participants: readonly Record<string, unknown>[] }[]>(['conversations']) ?? [];
    expect(conversation?.participants[0]?.['profileDecor']).toEqual({ avatarRing: RING });
  });

  test('RETIRE un contour que la nouvelle identité ne porte plus, et garde la bannière', async () => {
    const h = harness({ served: [{ id: PEER, username: 'talkiedeux', displayName: 'Talkie Deux', avatar: null, ring: null, identityVersion: 'v3' }] });
    h.queryClient.setQueryData(['conversations'], row({ userId: PEER, displayName: 'Talkie Deux', profileDecor: { avatarRing: RING, banner: 'b1' } }));

    expect(await applyUserIdentityUpdated(h, { userId: PEER, identityVersion: 'v3' })).toBe(true);

    const [conversation] = h.queryClient.getQueryData<readonly { readonly participants: readonly Record<string, unknown>[] }[]>(['conversations']) ?? [];
    expect(conversation?.participants[0]?.['profileDecor']).toEqual({ avatarRing: null, banner: 'b1' });
  });

  test("ne crée aucune case sur une ligne qui partage l'identifiant sans décrire une personne", async () => {
    const h = harness({ served: [{ id: PEER, username: 'talkiedeux', displayName: null, avatar: null, ring: RING, identityVersion: 'v2' }] });
    h.queryClient.setQueryData(['badges'], [{ userId: PEER, count: 3 }]);

    expect(await applyUserIdentityUpdated(h, { userId: PEER, identityVersion: 'v2' })).toBe(true);

    expect(h.queryClient.getQueryData(['badges'])).toEqual([{ userId: PEER, count: 3 }]);
  });

  test('ne demande RIEN quand la version annoncée est celle qu\'il garde déjà', async () => {
    const h = harness();
    h.store.remember([{ id: PEER, username: 'talkiedeux', ring: RING, identityVersion: 'v2' }]);

    expect(await applyUserIdentityUpdated(h, { userId: PEER, identityVersion: 'v2' })).toBe(false);
    expect(h.asked).toEqual([]);
  });

  test('laisse le cache INTACT quand la route des identités refuse', async () => {
    const h = harness({ failing: true });
    h.queryClient.setQueryData(['conversations'], row({ userId: PEER, displayName: 'Talkie Deux' }));
    const before = h.queryClient.getQueryData(['conversations']);

    expect(await applyUserIdentityUpdated(h, { userId: PEER, identityVersion: 'v2' })).toBe(false);
    expect(h.queryClient.getQueryData(['conversations'])).toBe(before);
  });

  test("ne repeint pas sur une réponse qui sert une AUTRE version que l'annoncée", async () => {
    const h = harness({ served: [{ id: PEER, username: 'talkiedeux', ring: RING, identityVersion: 'v1' }] });
    h.queryClient.setQueryData(['conversations'], row({ userId: PEER, displayName: 'Talkie Deux' }));
    const before = h.queryClient.getQueryData(['conversations']);

    expect(await applyUserIdentityUpdated(h, { userId: PEER, identityVersion: 'v2' })).toBe(false);
    expect(h.queryClient.getQueryData(['conversations'])).toBe(before);
  });

  test('ne touche pas une rangée qui ne désigne pas la personne', async () => {
    const h = harness({ served: [{ id: PEER, username: 'talkiedeux', ring: RING, identityVersion: 'v2' }] });
    h.queryClient.setQueryData(['conversations'], row({ userId: 'autre-compte', displayName: 'Quelqu’un' }));
    const before = h.queryClient.getQueryData(['conversations']);

    expect(await applyUserIdentityUpdated(h, { userId: PEER, identityVersion: 'v2' })).toBe(true);
    expect(h.queryClient.getQueryData(['conversations'])).toBe(before);
  });

  test('le NOM affiché suit : le compte prend nom et pseudo servis, la ligne de participant son nom composé', async () => {
    const h = harness({ served: [{ id: PEER, username: 'talkie_2', displayName: 'Talkie Deux bis', avatar: null, ring: null, identityVersion: 'v2' }] });
    h.queryClient.setQueryData(['conversations'], row({ userId: PEER, displayName: 'Talkie Deux', firstName: 'Talkie', user: { id: PEER, username: 'talkiedeux', displayName: 'Talkie Deux', firstName: 'Talkie', lastName: 'Deux' } }));

    expect(await applyUserIdentityUpdated(h, { userId: PEER, identityVersion: 'v2' })).toBe(true);

    const [conversation] = h.queryClient.getQueryData<readonly { readonly participants: readonly Record<string, unknown>[] }[]>(['conversations']) ?? [];
    const participant = conversation?.participants[0];
    expect(participant?.['displayName']).toBe('Talkie Deux bis');
    expect(participant?.['firstName']).toBe('Talkie');
    expect(participant?.['user']).toEqual({ id: PEER, username: 'talkie_2', displayName: 'Talkie Deux bis', firstName: 'Talkie', lastName: 'Deux' });
  });

  test("un nom d'affichage EFFACÉ : prénom et nom inconnus restent, la ligne de participant garde son nom composé", async () => {
    const h = harness({ served: [{ id: PEER, username: 'talkiedeux', displayName: null, avatar: null, ring: null, identityVersion: 'v2' }] });
    h.queryClient.setQueryData(['conversations'], row({ userId: PEER, displayName: 'Talkie Deux', user: { id: PEER, username: 'talkiedeux', displayName: 'TD', firstName: 'Talkie', lastName: 'Deux' } }));

    expect(await applyUserIdentityUpdated(h, { userId: PEER, identityVersion: 'v2' })).toBe(true);

    const [conversation] = h.queryClient.getQueryData<readonly { readonly participants: readonly Record<string, unknown>[] }[]>(['conversations']) ?? [];
    expect(conversation?.participants[0]?.['displayName']).toBe('Talkie Deux');
    expect(conversation?.participants[0]?.['user']).toEqual({ id: PEER, username: 'talkiedeux', displayName: null, firstName: 'Talkie', lastName: 'Deux' });
  });
});
