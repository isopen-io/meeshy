import { describe, expect, test } from 'bun:test';

import { communityMembersQueryKey, type CommunityMember } from '@/lib/api/community-members';
import { friendRequestsQueryKey, type FriendRequestRecord } from '@/lib/api/friend-requests';
import type { ApiResult } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { communityFixture, setupCommunityScreenTests, tick, VIEWER_ID } from '@/test-support/community-screen-harness';
import type { RoutedReply } from '@/test-support/routed-transport';

/**
 * **« INVITER » POUSSE UN ÉCRAN, COMME SUR iOS** (#18318, constat N5) — le
 * détail d'une communauté ouvre l'invitation par une route
 * (`router.push(.communityInvite(id))` sur iOS), plus par une feuille modale :
 * l'adresse porte l'invitation, le chevron revient au détail, et l'issue se dit
 * dans la pastille du détail une fois revenu. L'écran Membres garde sa feuille,
 * comme `CommunityMembersView` d'iOS.
 */

const { mounter, mountAt, waitFor } = setupCommunityScreenTests();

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

const writes: RoutedReply = (req) => (req.method === 'POST' ? ({ ok: true, data: null } as ApiResult<unknown>) : undefined);

const seed = () => {
  appQueryClient.setQueryData(communityMembersQueryKey('m-club'), { pages: [{ members: [owner], nextOffset: null }], pageParams: [0] });
  appQueryClient.setQueryData(friendRequestsQueryKey('accepted'), { pages: [{ requests: [friendship], nextCursor: null }], pageParams: [null] });
};

const memberIds = () =>
  (appQueryClient.getQueryData<{ pages: { members: CommunityMember[] }[] }>(communityMembersQueryKey('m-club'))?.pages ?? []).flatMap((page) => page.members.map((member) => member.userId));

describe('« Inviter » depuis le détail', () => {
  test('pousse l’écran d’invitation : l’adresse le porte, et ce n’est pas une fenêtre modale', async () => {
    const { host } = await mountAt({ url: '/communities/m-club', community: communityFixture(), ready: '[data-community-hero]', replies: [writes], seed });
    await mounter.click(host.querySelector<HTMLElement>('[data-community-invite-open]'));
    const screen = await waitFor(document, '[data-community-invite]');
    expect(window.location.pathname).toBe('/communities/m-club/invite');
    expect(screen?.tagName).not.toBe('DIALOG');
    expect(screen?.closest('dialog')).toBeNull();
  });

  test('ouvert par son adresse, l’écran se peint depuis le cache et son chevron mène au détail', async () => {
    const { host } = await mountAt({ url: '/communities/m-club/invite', community: communityFixture(), ready: '[data-community-invite]', replies: [writes], seed });
    const back = host.querySelector<HTMLAnchorElement>('[data-community-invite-back]');
    expect(back?.getAttribute('href')).toBe('/communities/m-club');
    expect(host.querySelector('[data-community-invite]')?.textContent).toContain('Club');
    expect(await waitFor(host, '[data-community-invite-candidate="u-awa"]')).not.toBeNull();
  });

  test('inviter revient au détail aussitôt, la personne est déjà membre, et l’issue s’y dit', async () => {
    const { host } = await mountAt({ url: '/communities/m-club', community: communityFixture(), ready: '[data-community-hero]', replies: [writes], seed });
    await mounter.click(host.querySelector<HTMLElement>('[data-community-invite-open]'));
    await mounter.click(await waitFor(document, '[data-community-invite-candidate="u-awa"]'));
    await mounter.click(document.querySelector<HTMLElement>('[data-community-invite-submit]'));

    expect(memberIds()).toContain('u-awa');
    await waitFor(host, '[data-community-hero]');
    expect(window.location.pathname).toBe('/communities/m-club');
    expect(document.querySelector('[data-community-invite]')).toBeNull();
    for (let attempt = 0; attempt < 40 && !(host.querySelector('[data-community-detail-announce]')?.textContent ?? '').includes('a rejoint'); attempt += 1) await tick();
    expect(host.querySelector('[data-community-detail-announce]')?.textContent).toContain('1 personne a rejoint la communauté.');
  });
});

describe('« Inviter » depuis les Membres', () => {
  test('garde sa feuille, comme iOS', async () => {
    const { host } = await mountAt({ url: '/communities/m-club/members', community: communityFixture(), ready: '[data-community-members-back]', replies: [writes], seed });
    await mounter.click(host.querySelector<HTMLElement>('[data-community-members-invite]'));
    const sheet = await waitFor(document, '[data-community-invite]');
    expect(sheet?.closest('dialog') ?? (sheet?.tagName === 'DIALOG' ? sheet : null)).not.toBeNull();
    expect(window.location.pathname).toBe('/communities/m-club/members');
  });
});
