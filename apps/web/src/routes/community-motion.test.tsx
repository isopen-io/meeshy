import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { CommunitySummary } from '@/lib/api/communities';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCommunityMembershipCatalog } from '@/lib/i18n-community-membership-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CommunityStats } from './community-detail-parts';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadCommunityMembershipCatalog('fr')]);
});

afterEach(() => mounter.unmountAll());

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const community = (over: Partial<CommunitySummary> = {}): CommunitySummary => ({
  id: 'm-club',
  identifier: 'mshy_club',
  name: 'Club',
  description: null,
  avatar: null,
  banner: null,
  isPrivate: false,
  createdBy: 'u-owner',
  memberCount: 10,
  conversationCount: 0,
  ...over,
});

describe('les compteurs du détail rebondissent quand un geste les fait bouger', () => {
  test('membres et conversations, zéro compris', async () => {
    const host = await mounter.mount(<CommunityStats language="fr" community={community()} />);
    expect(host.querySelector('.kit-toggle-pop')).toBeNull();
    await mounter.rerender(host, <CommunityStats language="fr" community={community({ memberCount: 11, conversationCount: 1 })} />);
    expect(host.querySelector('.kit-toggle-pop [data-community-members-count]')?.textContent).toBe('11');
    expect(host.querySelector('.kit-toggle-pop [data-community-conversations-count]')?.textContent).toBe('1');
    await mounter.rerender(host, <CommunityStats language="fr" community={community({ memberCount: 11, conversationCount: 0 })} />);
    expect(host.querySelector('[data-community-conversations-count]')?.textContent).toBe('0');
  });
});
