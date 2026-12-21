import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import { CONVERSATIONS_QUERY_KEY } from '@/lib/api/conversations';

import { servedPresenceSnapshotByIdInConversations } from './known-people-cache';

/**
 * LA PRÉSENCE SERVIE PAR LA LISTE DES CONVERSATIONS, AVEC SA DATE (#25271) — la plaque de la carte dit « vu il y a … »
 * d'une date que le serveur a SERVIE, jamais d'une date déduite : la lecture rend l'état ET la date telle quelle, et
 * rien quand le serveur n'a rien servi (présence masquée par la loi d'amitié).
 */

const NOW = Date.parse('2026-12-21T15:00:00Z');
const PEER = '65a1b2c3d4e5f60718293a4b';

const clientWith = (user: Readonly<Record<string, unknown>>): QueryClient => {
  const client = new QueryClient();
  client.setQueryData(CONVERSATIONS_QUERY_KEY, { pages: [{ conversations: [{ id: 'c1', participants: [{ userId: PEER, user: { id: PEER, username: 'awa', ...user } }] }] }] });
  return client;
};

describe('la présence servie d’une personne', () => {
  test('hors ligne avec une date servie : l’état et la date, telle quelle', () => {
    const client = clientWith({ isOnline: false, lastActiveAt: '2026-12-21T14:48:00Z' });
    expect(servedPresenceSnapshotByIdInConversations(client, PEER, NOW)).toEqual({ status: 'offline', lastActiveAt: '2026-12-21T14:48:00Z' });
  });

  test('« en ligne » sans date (un Ami, #13928) : l’état, et aucune date', () => {
    expect(servedPresenceSnapshotByIdInConversations(clientWith({ isOnline: true, lastActiveAt: null }), PEER, NOW)).toEqual({ status: 'online', lastActiveAt: null });
  });

  test('rien de servi : rien', () => {
    expect(servedPresenceSnapshotByIdInConversations(clientWith({}), PEER, NOW)).toBeUndefined();
    expect(servedPresenceSnapshotByIdInConversations(new QueryClient(), PEER, NOW)).toBeUndefined();
  });
});
