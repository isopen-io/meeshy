import { describe, expect, test } from 'bun:test';
import { QueryClient, type InfiniteData } from '@tanstack/react-query';

import { addableConversationsOf, canAddConversationsTo } from '@/lib/communities/view';

import { communityConversationsQueryKey, communityQueryKey, type CommunityConversationPage, type CommunitySummary } from './communities';
import { performAddConversationToCommunity } from './community-actions';
import { conversationDefaults } from './fixtures-base';
import type { ApiResult, HttpRequest, HttpTransport } from './http';
import type { Conversation } from './types';

/**
 * AJOUTER UNE DE SES CONVERSATIONS À UNE COMMUNAUTÉ (#21932) — miroir
 * `CommunityAddChannelViewModel` d'iOS, optimiste comme le veut le web : la
 * ligne entre dans les conversations de la communauté et le compteur monte au
 * geste ; un refus de la passerelle rend exactement le cache d'avant.
 */

const community = (overrides: Partial<CommunitySummary> = {}): CommunitySummary => ({
  id: 'c1',
  identifier: 'mshy_c1',
  name: 'Club',
  description: null,
  avatar: null,
  banner: null,
  isPrivate: false,
  createdBy: 'u-owner',
  memberCount: 4,
  conversationCount: 1,
  viewerRole: 'admin',
  ...overrides,
});

const conversation = (overrides: Partial<Conversation> = {}): Conversation => ({
  ...conversationDefaults,
  id: 'conv-ateliers',
  title: 'Ateliers',
  type: 'group',
  memberCount: 6,
  participants: [],
  currentUserRole: 'admin',
  ...overrides,
});

const servedRow = { id: 'conv-ateliers', identifier: 'ateliers', title: 'Ateliers', type: 'group', avatar: null, description: null, memberCount: 6, lastMessageAt: null };

function setup({ online = true, answer }: { readonly online?: boolean; readonly answer: ApiResult<unknown> }) {
  const queryClient = new QueryClient();
  queryClient.setQueryData(communityQueryKey('mshy_c1'), community());
  queryClient.setQueryData<InfiniteData<CommunityConversationPage, number>>(communityConversationsQueryKey('c1'), {
    pages: [{ conversations: [{ ...servedRow, id: 'conv-general', identifier: 'general', title: 'Général' }], nextOffset: null }],
    pageParams: [0],
  });
  const sent: HttpRequest[] = [];
  let release: () => void = () => undefined;
  const transport = {
    request: (request: HttpRequest) => {
      sent.push(request);
      return new Promise<ApiResult<unknown>>((resolve) => (release = () => resolve(answer)));
    },
  } as unknown as HttpTransport;
  const deps = { source: 'gateway' as const, transport, queryClient, isOnline: () => online };
  const rows = () => queryClient.getQueryData<InfiniteData<CommunityConversationPage, number>>(communityConversationsQueryKey('c1'))?.pages.flatMap((page) => page.conversations.map((row) => row.id)) ?? [];
  const count = () => queryClient.getQueryData<CommunitySummary>(communityQueryKey('mshy_c1'))?.conversationCount;
  return { deps, sent, rows, count, release: () => release() };
}

describe('ajouter une conversation à une communauté', () => {
  test('au geste, la ligne entre et le compteur monte ; la passerelle confirme', async () => {
    const { deps, sent, rows, count, release } = setup({ answer: { ok: true, data: servedRow } });
    const pending = performAddConversationToCommunity({ community: community(), conversation: conversation(), deps });
    expect(rows()).toEqual(['conv-ateliers', 'conv-general']);
    expect(count()).toBe(2);
    expect(sent[0]?.method).toBe('POST');
    expect(sent[0]?.path).toBe('/api/v1/communities/c1/conversations/conv-ateliers');
    release();
    expect(await pending).toEqual({ status: 'added' });
    expect(rows()).toEqual(['conv-ateliers', 'conv-general']);
    expect(count()).toBe(2);
  });

  for (const status of [403, 404, 409]) {
    test(`un refus ${status} rend exactement le cache d’avant`, async () => {
      const { deps, rows, count, release } = setup({ answer: { ok: false, status, error: 'non' } });
      const pending = performAddConversationToCommunity({ community: community(), conversation: conversation(), deps });
      release();
      expect(await pending).toEqual({ status: 'refused' });
      expect(rows()).toEqual(['conv-general']);
      expect(count()).toBe(1);
    });
  }

  test('un salon trop peuplé pour un seul geste (409 COMMUNITY_ADDITION_TOO_MANY_ENTRANTS) rend le plafond servi et le cache d’avant (#22208)', async () => {
    const { deps, rows, count, release } = setup({ answer: { ok: false, status: 409, error: 'x', code: 'COMMUNITY_ADDITION_TOO_MANY_ENTRANTS', limit: 30 } });
    const pending = performAddConversationToCommunity({ community: community(), conversation: conversation(), deps });
    release();
    expect(await pending).toEqual({ status: 'tooMany', limit: 30 });
    expect(rows()).toEqual(['conv-general']);
    expect(count()).toBe(1);
  });

  test('le budget d’ajouts épuisé (429 COMMUNITY_ADDITION_BUDGET_EXCEEDED) se dit pour lui-même (#22208)', async () => {
    const { deps, rows, release } = setup({ answer: { ok: false, status: 429, error: 'x', code: 'COMMUNITY_ADDITION_BUDGET_EXCEEDED' } });
    const pending = performAddConversationToCommunity({ community: community(), conversation: conversation(), deps });
    release();
    expect(await pending).toEqual({ status: 'throttled' });
    expect(rows()).toEqual(['conv-general']);
  });

  test('une panne rend le cache d’avant et se dit autrement qu’un refus', async () => {
    const { deps, rows, release } = setup({ answer: { ok: false, status: 500, error: 'x' } });
    const pending = performAddConversationToCommunity({ community: community(), conversation: conversation(), deps });
    release();
    expect(await pending).toEqual({ status: 'error' });
    expect(rows()).toEqual(['conv-general']);
  });

  test('hors ligne, rien ne part et rien ne bouge', async () => {
    const { deps, sent, rows, count } = setup({ online: false, answer: { ok: true, data: servedRow } });
    expect(await performAddConversationToCommunity({ community: community(), conversation: conversation(), deps })).toEqual({ status: 'offline' });
    expect(sent).toHaveLength(0);
    expect(rows()).toEqual(['conv-general']);
    expect(count()).toBe(1);
  });
});

describe('ce que la feuille propose', () => {
  test('les conversations que le lecteur administre, hors celles déjà rattachées à cette communauté', () => {
    const offered = addableConversationsOf(
      [
        conversation({ id: 'a', currentUserRole: 'admin' }),
        conversation({ id: 'b', currentUserRole: 'creator' }),
        conversation({ id: 'c', currentUserRole: 'member' }),
        conversation({ id: 'd', currentUserRole: 'moderator' }),
        conversation({ id: 'e', currentUserRole: 'admin', communityId: 'c1' }),
        conversation({ id: 'f', currentUserRole: 'admin', communityId: 'c2' }),
        conversation({ id: 'g', currentUserRole: 'admin', type: 'direct' }),
      ],
      'c1',
    ).map((row) => row.id);
    expect(offered).toEqual(['a', 'b', 'f']);
  });

  test('seul qui administre la communauté (rôle servi ou créateur) ajoute une conversation', () => {
    expect(canAddConversationsTo(community({ viewerRole: 'admin' }), 'u-x')).toBe(true);
    expect(canAddConversationsTo(community({ viewerRole: 'member' }), 'u-owner')).toBe(true);
    expect(canAddConversationsTo(community({ viewerRole: 'moderator' }), 'u-x')).toBe(false);
    expect(canAddConversationsTo(community({ viewerRole: 'member' }), 'u-x')).toBe(false);
    expect(canAddConversationsTo(community({ viewerRole: 'admin' }), null)).toBe(false);
  });
});
