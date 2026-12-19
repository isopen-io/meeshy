import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import type { Conversation } from '@meeshy/shared/types/conversation';
import type { CommunityDeletedEventData, CommunityUpdatedEventData } from '@meeshy/shared/types/socketio-events';

import { composeMentionList, conversationMentionReach } from '../view/mention-query';
import { applyCommunityDeletedEvent } from './community-deleted-live';
import { applyCommunityUpdatedEvent } from './community-live';
import { conversationQueryKey } from './conversations';

/**
 * **LA PORTÉE @ D'UN SALON SUIT SA COMMUNAUTÉ** (#24810) — `openCommunity`,
 * servi par la fiche du salon (#24603), n'était relu qu'à l'ouverture du fil :
 * une communauté rendue privée, supprimée ou désactivée laissait la liste @
 * proposer des contacts non membres jusqu'au prochain rechargement. Chaque
 * témoin assert sur ce que la fiche en cache REND, puis sur la liste @ qu'elle
 * alimente.
 */

const CLUB = '6650a0000000000000000001';
const OTHER = '6650a0000000000000000002';

const salon = (id: string, overrides: Partial<Conversation> = {}): Conversation =>
  ({
    id,
    type: 'group',
    status: 'active',
    visibility: 'public',
    communityId: CLUB,
    openCommunity: true,
    isActive: true,
    currentUserRole: 'member',
    participants: [{ userId: 'p1' }],
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  }) as unknown as Conversation;

const without = (conversation: Conversation, ...keys: readonly (keyof Conversation)[]): Conversation =>
  Object.fromEntries(Object.entries(conversation).filter(([key]) => !keys.includes(key as keyof Conversation))) as unknown as Conversation;

const updated = (overrides: Partial<CommunityUpdatedEventData> = {}): CommunityUpdatedEventData => ({
  communityId: CLUB,
  identifier: 'mshy_club',
  name: 'Club',
  description: null,
  avatar: null,
  banner: null,
  isPrivate: true,
  memberCount: 5,
  updatedAt: '2026-12-19T10:00:00.000Z',
  ...overrides,
});

const deleted = (reason: CommunityDeletedEventData['reason']): CommunityDeletedEventData => ({
  communityId: CLUB,
  reason,
  at: '2026-12-19T10:00:00.000Z',
});

const cached = (client: QueryClient, id: string): Conversation | undefined =>
  client.getQueryData<Conversation>(conversationQueryKey(id));

const mentionList = (conversation: Conversation | undefined): readonly string[] => {
  const reach = conversationMentionReach({
    conversation:
      conversation === undefined
        ? undefined
        : {
            type: conversation.type,
            openCommunity: conversation.openCommunity,
            currentUserRole: conversation.currentUserRole,
            participants: conversation.participants as readonly { readonly userId?: string | null }[],
          },
    viewerId: 'me',
    isGuest: false,
  });
  return composeMentionList({
    contacts: [{ id: 'u-friend', username: 'zoe', displayName: 'Zoé', badge: 'friend' }],
    participants: [{ id: 'p1', username: 'paul', displayName: 'Paul' }],
    remote: [],
    query: '',
    selfId: 'me',
    reach,
  }).map((candidate) => candidate.id);
};

describe('une communauté qui se ferme ferme la portée @ de ses salons ouverts (#24810)', () => {
  test('rendue privée pendant que le fil est ouvert : la liste @ revient aux membres, sans recharger', () => {
    const client = new QueryClient();
    client.setQueryData(conversationQueryKey('salon-1'), salon('salon-1'));
    expect(mentionList(cached(client, 'salon-1'))).toEqual(['u-friend', 'p1']);

    applyCommunityUpdatedEvent(client, updated({ isPrivate: true }));

    expect(cached(client, 'salon-1')?.openCommunity).toBe(false);
    expect(mentionList(cached(client, 'salon-1'))).toEqual(['p1']);
  });

  test('supprimée ou désactivée : la fiche de ses salons cesse de se dire ouverte', () => {
    (['deleted', 'deactivated'] as const).forEach((reason) => {
      const client = new QueryClient();
      client.setQueryData(conversationQueryKey('salon-1'), salon('salon-1'));

      applyCommunityDeletedEvent(client, deleted(reason));

      expect(cached(client, 'salon-1')?.openCommunity).toBe(false);
      expect(mentionList(cached(client, 'salon-1'))).toEqual(['p1']);
    });
  });

  test("les salons d'une autre communauté, et les conversations hors communauté, ne bougent pas", () => {
    const client = new QueryClient();
    const elsewhere = salon('salon-2', { communityId: OTHER });
    const direct = without(salon('dm-1', { type: 'direct' }), 'communityId', 'openCommunity');
    client.setQueryData(conversationQueryKey('salon-2'), elsewhere);
    client.setQueryData(conversationQueryKey('dm-1'), direct);

    applyCommunityUpdatedEvent(client, updated({ isPrivate: true }));
    applyCommunityDeletedEvent(client, deleted('deleted'));

    expect(cached(client, 'salon-2')).toBe(elsewhere);
    expect(cached(client, 'dm-1')).toBe(direct);
  });

  test('un renommage d’une communauté restée publique ne touche pas la fiche de ses salons', () => {
    const client = new QueryClient();
    const open = salon('salon-1');
    client.setQueryData(conversationQueryKey('salon-1'), open);

    applyCommunityUpdatedEvent(client, updated({ isPrivate: false, name: 'Nouveau nom' }));

    expect(cached(client, 'salon-1')).toBe(open);
  });

  test('rendue publique : la fiche fermée se relit, la passerelle seule dit si la communauté est vivante', () => {
    const client = new QueryClient();
    client.setQueryData(conversationQueryKey('salon-1'), salon('salon-1', { openCommunity: false }));

    applyCommunityUpdatedEvent(client, updated({ isPrivate: false }));

    expect(client.getQueryState(conversationQueryKey('salon-1'))?.isInvalidated).toBe(true);
    expect(cached(client, 'salon-1')?.openCommunity).toBe(false);
  });

  test("une fiche qui ne dit pas l'ouverture (serveur antérieur) reste sans l'ouverture", () => {
    const client = new QueryClient();
    const silent = without(salon('salon-1'), 'openCommunity');
    client.setQueryData(conversationQueryKey('salon-1'), silent);

    applyCommunityUpdatedEvent(client, updated({ isPrivate: true }));
    applyCommunityUpdatedEvent(client, updated({ isPrivate: false }));

    expect(cached(client, 'salon-1')).toBe(silent);
    expect(client.getQueryState(conversationQueryKey('salon-1'))?.isInvalidated).toBe(false);
  });
});
