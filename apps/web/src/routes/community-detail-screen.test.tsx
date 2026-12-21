import { describe, expect, test } from 'bun:test';

import { communityConversationsQueryKey } from '@/lib/api/communities';
import { CONVERSATIONS_QUERY_KEY } from '@/lib/api/conversations';
import type { ConversationsInfiniteData } from '@/lib/api/conversations-pages';
import { conversationDefaults } from '@/lib/api/fixtures-base';
import { appQueryClient } from '@/lib/api/query-client';
import type { Conversation } from '@/lib/api/types';
import { handInviteStatus } from '@/lib/communities/invite-status';
import { communityFixture, setupCommunityScreenTests, tick } from '@/test-support/community-screen-harness';
import type { RoutedReply } from '@/test-support/routed-transport';

const { mounter, mountAt, waitFor } = setupCommunityScreenTests();

const salon: Conversation = { ...conversationDefaults, id: 'cv-a', title: 'Salon A', type: 'group', memberCount: 3, participants: [], currentUserRole: 'admin' };

const seedLists = () => {
  appQueryClient.setQueryData(communityConversationsQueryKey('m-club'), { pages: [{ conversations: [], nextOffset: null }], pageParams: [0] });
  appQueryClient.setQueryData<ConversationsInfiniteData>(CONVERSATIONS_QUERY_KEY, {
    pages: [{ conversations: [salon], pagination: { limit: 30, offset: 0, total: 1, hasMore: false }, cursorPagination: { limit: 30, hasMore: false, nextCursor: null } }],
    pageParams: [undefined],
  });
};

const refuseWrites: RoutedReply = (req) => (req.method === 'POST' ? { ok: false, status: 403, error: 'non' } : undefined);

const openDetail = (replies: readonly RoutedReply[] = []) =>
  mountAt({ url: '/communities/m-club', community: communityFixture(), ready: '[data-community-tiles]', replies, seed: seedLists });

describe('le détail d’une communauté annonce ses bilans dans la pastille du kit', () => {
  test('un ajout refusé se dit à l’encre d’erreur, sans repousser la page', async () => {
    const { host } = await openDetail([refuseWrites]);
    await mounter.click(host.querySelector<HTMLElement>('[data-community-add-conversation-open]'));
    await mounter.click(await waitFor(document, '[data-community-add-conversation-candidate="cv-a"]'));
    await tick();
    const pill = host.querySelector('[data-community-detail-announce]');
    expect(pill?.textContent).toBe('Vous ne pouvez pas ajouter cette conversation.');
    expect(pill?.getAttribute('data-announce-tone')).toBe('error');
    expect(host.querySelector('[data-community-invite-status]')).toBeNull();
  });

  test('le bilan d’une invitation remis par la création se dit à l’arrivée', async () => {
    handInviteStatus('m-club', '2 personnes ont rejoint la communauté.');
    const { host } = await openDetail();
    expect(host.querySelector('[data-community-detail-announce]')?.textContent).toBe('2 personnes ont rejoint la communauté.');
  });
});

describe('zéro doublon', () => {
  test('conversations vides : « Ajouter une conversation » n’existe qu’en tuile', async () => {
    const { host } = await openDetail();
    expect(host.querySelectorAll('[data-community-add-conversation-open]').length).toBe(1);
    expect(host.querySelector('[data-community-conversations-empty] button')).toBeNull();
  });
});
