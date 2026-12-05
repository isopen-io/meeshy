import { describe, expect, test } from 'bun:test';
import { act } from 'react';

import { communitiesQueryKey } from '@/lib/api/communities';
import { communityJoinRequestsQueryKey } from '@/lib/api/community-join-requests';
import { communityMembersQueryKey, type CommunityMember } from '@/lib/api/community-members';
import type { HttpRequest } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { communityFixture, setupCommunityScreenTests, tick, VIEWER_ID } from '@/test-support/community-screen-harness';

const { mountAt } = setupCommunityScreenTests();

const touchEvent = (type: string, clientY: number): Event => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'touches', { value: type === 'touchend' ? [] : [{ clientY }] });
  return event;
};

const pull = async (host: ParentNode) => {
  const scroller = host.querySelector('#contenu');
  act(() => {
    scroller?.dispatchEvent(touchEvent('touchstart', 0));
    scroller?.dispatchEvent(touchEvent('touchmove', 400));
  });
  act(() => {
    scroller?.dispatchEvent(touchEvent('touchend', 400));
  });
  await tick();
};

const owner: CommunityMember = { id: 'row-owner', userId: VIEWER_ID, role: 'admin', name: 'Owner', username: 'owner', avatar: null, online: false };

const reads = (calls: () => readonly HttpRequest[], fragment: string) => calls().filter((call) => call.method === 'GET' && call.path.includes(fragment)).length;

describe('tirer pour rafraîchir, comme iOS', () => {
  test('la liste des communautés se recharge quand on la tire en haut', async () => {
    const { host, calls } = await mountAt({
      url: '/communities',
      community: communityFixture(),
      ready: '[data-community-grid]',
      seed: () => appQueryClient.setQueryData(communitiesQueryKey(''), { pages: [{ communities: [communityFixture()], nextOffset: null }], pageParams: [0] }),
    });
    expect(host.querySelector('[data-pull-mark]')).not.toBeNull();
    expect(host.querySelector('#contenu')?.className).toContain('overscroll-contain');
    const before = reads(calls, '/communities');
    await pull(host);
    expect(reads(calls, '/communities')).toBeGreaterThan(before);
  });

  test('les membres et les demandes en attente se rechargent ensemble', async () => {
    const { host, calls } = await mountAt({
      url: '/communities/m-club/members',
      community: communityFixture(),
      ready: '[data-community-members-back]',
      seed: () => {
        appQueryClient.setQueryData(communityMembersQueryKey('m-club'), { pages: [{ members: [owner], nextOffset: null }], pageParams: [0] });
        appQueryClient.setQueryData(communityJoinRequestsQueryKey('m-club'), { pages: [{ requests: [], nextCursor: null }], pageParams: [null] });
      },
    });
    expect(host.querySelector('[data-pull-mark]')).not.toBeNull();
    expect(host.querySelector('#contenu')?.className).toContain('overscroll-contain');
    const members = reads(calls, '/members');
    const requests = reads(calls, '/join-requests');
    await pull(host);
    expect(reads(calls, '/members')).toBeGreaterThan(members);
    expect(reads(calls, '/join-requests')).toBeGreaterThan(requests);
  });
});
