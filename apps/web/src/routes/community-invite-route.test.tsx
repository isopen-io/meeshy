import { afterEach, describe, expect, test } from 'bun:test';

import { communityConversationsQueryKey } from '@/lib/api/communities';
import { communityMembersQueryKey, type CommunityMember } from '@/lib/api/community-members';
import { friendRequestsQueryKey, type FriendRequestRecord } from '@/lib/api/friend-requests';
import { appQueryClient } from '@/lib/api/query-client';
import { communityFixture, setupCommunityScreenTests, tick, VIEWER_ID } from '@/test-support/community-screen-harness';
import { stubGlobal } from '@/test-support/global-patch';
import type { RoutedReply } from '@/test-support/routed-transport';

/**
 * « INVITER » EST UN ÉCRAN POUSSÉ, COMME SUR iOS (#18318, constat N5) — miroir
 * `router.push(.communityInvite(id))`. L'adresse porte l'invitation, le
 * chevron revient à l'écran d'origine (détail ou Membres), et le bilan de
 * l'envoi se dit chez cet écran une fois la passerelle répondue.
 */

const { mounter, mountAt, waitFor } = setupCommunityScreenTests();

const undo: (() => void)[] = [];
const afterThis = (restore: () => void) => undo.push(restore);
afterEach(() => undo.splice(0).reverse().forEach((restore) => restore()));

const owner: CommunityMember = { id: 'row-owner', userId: VIEWER_ID, role: 'admin', name: 'Owner', username: 'owner', avatar: null, online: false };

const friendship: FriendRequestRecord = {
  id: 'fr-1',
  senderId: VIEWER_ID,
  receiverId: 'u-awa',
  status: 'accepted',
  message: null,
  createdAt: '2026-11-01T10:00:00.000Z',
  sender: { id: VIEWER_ID, username: 'owner', displayName: 'Owner', avatar: null },
  receiver: { id: 'u-awa', username: 'awa', displayName: 'Awa', avatar: null },
};

const writes: RoutedReply = (req) => (req.method === 'POST' ? { ok: true, data: null } : undefined);

const seed = () => {
  appQueryClient.setQueryData(communityConversationsQueryKey('m-club'), { pages: [{ conversations: [], nextOffset: null }], pageParams: [0] });
  appQueryClient.setQueryData(communityMembersQueryKey('m-club'), { pages: [{ members: [owner], nextOffset: null }], pageParams: [0] });
  appQueryClient.setQueryData(friendRequestsQueryKey('accepted'), { pages: [{ requests: [friendship], nextCursor: null }], pageParams: [null] });
};

const mount = (url: string, ready: string) => mountAt({ url, community: communityFixture(), ready, replies: [writes], seed });

const waitUntil = async (done: () => boolean) => {
  for (let attempt = 0; attempt < 80 && !done(); attempt += 1) await tick();
  return done();
};

const inviteAndSend = async () => {
  await mounter.click(await waitFor(document, '[data-community-invite-candidate="u-awa"]'));
  await mounter.click(document.querySelector<HTMLElement>('[data-community-invite-submit]'));
};

describe('« Inviter » pousse un écran, comme iOS', () => {
  test('depuis le détail, l’adresse porte l’invitation et rien ne s’ouvre en modale', async () => {
    const { host } = await mount('/communities/m-club', '[data-community-tiles]');
    await mounter.click(host.querySelector<HTMLElement>('[data-community-invite-open]'));
    expect(await waitUntil(() => window.location.pathname === '/communities/m-club/invite')).toBe(true);
    expect(await waitFor(host, '[data-community-invite-candidate="u-awa"]')).not.toBeNull();
    expect(document.querySelector('dialog[data-community-invite]')).toBeNull();
  });

  test('ouvert par son adresse, l’écran se suffit et son chevron mène au détail', async () => {
    const { host } = await mount('/communities/m-club/invite', '[data-community-invite-back]');
    expect(host.querySelector('[data-community-invite-back]')?.getAttribute('href')).toBe('/communities/m-club');
    expect(await waitFor(host, '[data-community-invite-candidate="u-awa"]')).not.toBeNull();
  });

  test('envoyer revient au détail, qui dit le bilan', async () => {
    const { host } = await mount('/communities/m-club', '[data-community-tiles]');
    await mounter.click(host.querySelector<HTMLElement>('[data-community-invite-open]'));
    await inviteAndSend();
    expect(await waitUntil(() => window.location.pathname === '/communities/m-club')).toBe(true);
    expect(await waitUntil(() => (host.querySelector('[data-community-detail-announce]')?.textContent ?? '').includes('a rejoint la communauté'))).toBe(true);
  });

  test('depuis Membres, envoyer revient à Membres, qui dit le bilan', async () => {
    afterThis(stubGlobal(window, 'navigation', { canGoBack: true }));
    const { host } = await mount('/communities/m-club/members', '[data-community-members-back]');
    await mounter.click(host.querySelector<HTMLElement>('[data-community-members-invite]'));
    expect(await waitUntil(() => window.location.pathname === '/communities/m-club/invite')).toBe(true);
    await inviteAndSend();
    expect(await waitUntil(() => window.location.pathname === '/communities/m-club/members')).toBe(true);
    expect(await waitUntil(() => (host.querySelector('[data-community-members-announce]')?.textContent ?? '').includes('a rejoint la communauté'))).toBe(true);
  });
});
