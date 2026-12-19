import { describe, expect, test } from 'bun:test';

import type { CommunityJoinRequest } from '@/lib/api/community-join-requests';
import type { ApiResult } from '@/lib/api/http';
import { communityJoinRequestsQueryKey } from '@/lib/api/community-join-requests';
import { communityMembersQueryKey, type CommunityMember } from '@/lib/api/community-members';
import { friendRequestsQueryKey, type FriendRequestRecord } from '@/lib/api/friend-requests';
import { appQueryClient } from '@/lib/api/query-client';
import { ANNOUNCEMENT_DURATION_MS } from '@/lib/view/use-live-announcer';
import { communityFixture, setupCommunityScreenTests, tick, VIEWER_ID } from '@/test-support/community-screen-harness';
import { stubGlobal } from '@/test-support/global-patch';
import type { RoutedReply } from '@/test-support/routed-transport';

const { mounter, mountAt, waitFor } = setupCommunityScreenTests();

const member = (over: Partial<CommunityMember>): CommunityMember => ({
  id: 'row-owner',
  userId: VIEWER_ID,
  role: 'admin',
  name: 'Owner',
  username: 'owner',
  avatar: null,
  online: false,
  ...over,
});

const request: CommunityJoinRequest = {
  id: 'jr-1',
  userId: 'u-lea',
  name: 'Léa',
  username: 'lea',
  avatar: null,
  country: null,
  createdAt: '2026-12-01T10:00:00.000Z',
};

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

const writes: RoutedReply = (req) => (req.method === 'POST' || req.method === 'PATCH' ? { ok: true, data: null } : undefined);

const seed = (members: readonly CommunityMember[], requests: readonly CommunityJoinRequest[] = []) => {
  appQueryClient.setQueryData(communityMembersQueryKey('m-club'), { pages: [{ members, nextOffset: null }], pageParams: [0] });
  appQueryClient.setQueryData(communityJoinRequestsQueryKey('m-club'), { pages: [{ requests, nextCursor: null }], pageParams: [null] });
  appQueryClient.setQueryData(friendRequestsQueryKey('accepted'), { pages: [{ requests: [friendship], nextCursor: null }], pageParams: [null] });
};

const open = async (members: readonly CommunityMember[], requests: readonly CommunityJoinRequest[] = []) => {
  return mountAt({ url: '/communities/m-club/members', community: communityFixture(), ready: '[data-community-members-back]', replies: [writes], seed: () => seed(members, requests) });
};

const announced = (host: ParentNode) => (host.querySelector('[data-community-members-announce]')?.textContent ?? '').trim();

describe('l’écran Membres annonce chaque geste, puis se tait', () => {
  test('après une invitation, une demande acceptée s’annonce encore ; la pastille se vide ensuite', async () => {
    const restore = stubGlobal(window, 'navigation', { canGoBack: true });
    try {
      const { host } = await open([member({})], [request]);
      await mounter.click(host.querySelector<HTMLElement>('[data-community-members-invite]'));
      const candidate = await waitFor(document, '[data-community-invite-candidate]:not([disabled])');
      await mounter.click(candidate);
      await mounter.click(document.querySelector<HTMLElement>('[data-community-invite-submit]'));
      await waitFor(host, '[data-community-join-request-accept]');
      await tick();
      expect(announced(host)).toContain('a rejoint la communauté');
      await mounter.click(host.querySelector<HTMLElement>('[data-community-join-request-accept]'));
      await tick();
      expect(announced(host)).toContain('Léa fait désormais partie de la communauté.');
      await tick(ANNOUNCEMENT_DURATION_MS + 100);
      await tick(400);
      expect(announced(host)).toBe('');
    } finally {
      restore();
    }
  }, 10000);
});

describe('zéro doublon', () => {
  test('liste vide : « Inviter » n’existe que dans l’en-tête', async () => {
    const { host } = await open([]);
    expect(host.querySelector('[data-community-members-invite]')).not.toBeNull();
    expect(host.querySelector('[data-community-members-empty] button')).toBeNull();
  });
});

describe('les demandes en attente s’enchaînent', () => {
  test('deux acceptations successives, sans attendre la première, partent toutes deux', async () => {
    const second: CommunityJoinRequest = { ...request, id: 'jr-2', userId: 'u-moussa', name: 'Moussa', username: 'moussa' };
    const held: RoutedReply = (req) => (req.method === 'POST' ? (new Promise(() => undefined) as unknown as ApiResult<unknown>) : undefined);
    const { host, calls } = await mountAt({ url: '/communities/m-club/members', community: communityFixture(), ready: '[data-community-members-back]', replies: [held], seed: () => seed([member({})], [request, second]) });
    await mounter.click(host.querySelector<HTMLElement>('[data-community-join-request="jr-1"] [data-community-join-request-accept]'));
    const next = host.querySelector<HTMLButtonElement>('[data-community-join-request="jr-2"] [data-community-join-request-accept]');
    expect(next?.disabled).toBe(false);
    await mounter.click(next);
    expect(calls().filter((req) => req.method === 'POST').map((req) => req.path)).toEqual(['/api/v1/communities/m-club/join-requests/jr-1/accept', '/api/v1/communities/m-club/join-requests/jr-2/accept']);
  });

  test('une demande se déclare rangée animable par son identifiant', async () => {
    const { host } = await open([member({})], [request]);
    expect(host.querySelector('[data-community-join-request="jr-1"]')?.getAttribute('data-row')).toBe('jr-1');
  });
});
