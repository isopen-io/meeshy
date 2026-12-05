import { describe, expect, test } from 'bun:test';

import { QueryClient } from '@tanstack/react-query';

import { applyRelationSettingsChanged, relationSettingsChangeOf } from './settings-changed-live';

const ALICE = '6650a1b2c3d4e5f6a7b8c9d0';
const BOB = '6650a1b2c3d4e5f6a7b8c9d1';

const watched = (scope: 'person' | 'battery' | 'phone-reachability', userId = ALICE) =>
  ({ userId, scope, queryKey: ['relations', scope, userId] as const });

describe('relation:settings-changed (#19397) — décodage', () => {
  test('lit l\'autre et la famille à relire', () => {
    expect(relationSettingsChangeOf({ userId: ALICE, scope: 'battery', at: '2026-12-05T23:00:00.000Z' })).toEqual({ userId: ALICE, scope: 'battery' });
  });

  test('refuse une famille inconnue, un identifiant manquant ou une charge illisible', () => {
    expect(relationSettingsChangeOf({ userId: ALICE, scope: 'location' })).toBeNull();
    expect(relationSettingsChangeOf({ scope: 'person' })).toBeNull();
    expect(relationSettingsChangeOf('relation:settings-changed')).toBeNull();
    expect(relationSettingsChangeOf(null)).toBeNull();
  });
});

describe('relation:settings-changed (#19397) — la fiche ouverte se relit', () => {
  const seeded = (): QueryClient => {
    const client = new QueryClient();
    for (const scope of ['person', 'battery', 'phone-reachability'] as const) {
      client.setQueryData(['relations', scope, ALICE], { stale: false });
      client.setQueryData(['relations', scope, BOB], { stale: false });
    }
    return client;
  };
  const invalidated = (client: QueryClient) =>
    client.getQueryCache().getAll().filter((query) => query.state.isInvalidated).map((query) => query.queryKey);

  test('une charge qui nomme la personne et la famille de la fiche invalide SA lecture, et seulement elle', () => {
    const client = seeded();
    const applied = applyRelationSettingsChanged(client, watched('battery'), { userId: ALICE, scope: 'battery', at: 'x' });

    expect(applied).toBe(true);
    expect(invalidated(client)).toEqual([['relations', 'battery', ALICE]]);
  });

  test('une autre personne ou une autre famille ne relit rien', () => {
    const client = seeded();
    const autrePersonne = applyRelationSettingsChanged(client, watched('person'), { userId: BOB, scope: 'person', at: 'x' });
    const autreFamille = applyRelationSettingsChanged(client, watched('person'), { userId: ALICE, scope: 'phone-reachability', at: 'x' });

    expect([autrePersonne, autreFamille]).toEqual([false, false]);
    expect(invalidated(client)).toEqual([]);
  });

  test('une charge illisible ne relit rien', () => {
    const client = seeded();
    expect(applyRelationSettingsChanged(client, watched('person'), { scope: 'person' })).toBe(false);
    expect(invalidated(client)).toEqual([]);
  });
});
