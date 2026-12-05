import { describe, expect, test } from 'bun:test';
import { act } from 'react';

import { communitiesQueryKey, type CommunitySummary } from '@/lib/api/communities';
import { appQueryClient } from '@/lib/api/query-client';
import { communityFixture, setupCommunityScreenTests, tick } from '@/test-support/community-screen-harness';

const { mountAt } = setupCommunityScreenTests();

const page = (communities: readonly CommunitySummary[]) => ({ pages: [{ communities, nextOffset: null }], pageParams: [0] });

const entering = (host: ParentNode) =>
  [...host.querySelectorAll<HTMLElement>('[data-community-grid] > li[data-community-card-enter]')].map((li) => ({
    id: li.querySelector('[data-community-card]')?.getAttribute('data-community-card'),
    rank: li.style.getPropertyValue('--community-card-rank'),
  }));

describe('les cartes qui arrivent montent en cascade, comme iOS', () => {
  test('la grille servie depuis le cache se peint sans entrée, les cartes neuves montent à leur rang', async () => {
    const { host } = await mountAt({
      url: '/communities',
      community: communityFixture(),
      ready: '[data-community-grid]',
      seed: () => appQueryClient.setQueryData(communitiesQueryKey(''), page([communityFixture({ id: 'm-a', name: 'A' })])),
    });
    expect(entering(host)).toEqual([]);
    act(() => {
      appQueryClient.setQueryData(
        communitiesQueryKey(''),
        page([communityFixture({ id: 'm-a', name: 'A' }), communityFixture({ id: 'm-b', name: 'B' }), communityFixture({ id: 'm-c', name: 'C' })]),
      );
    });
    await tick();
    expect(entering(host)).toEqual([
      { id: 'm-b', rank: '0' },
      { id: 'm-c', rank: '1' },
    ]);
    expect(host.querySelector('[data-community-card="m-a"]')?.closest('li')?.hasAttribute('data-community-card-enter')).toBe(false);
  });
});
