import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { CommunitySummary } from '@/lib/api/communities';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCommunityMembershipCatalog } from '@/lib/i18n-community-membership-catalog';
import { loadLinkFamiliesCatalog } from '@/lib/i18n-link-families-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { communityLinkActions } from './community-link';
import { CommunityStats } from './community-detail-parts';
import { CopyRowAction, DetailActions } from './link-families-parts';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const noop = () => undefined;
const CHECK_PATH = 'M229.66,77.66';

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadLinkFamiliesCatalog('fr'), loadCommunityMembershipCatalog('fr')]);
});

afterEach(() => mounter.unmountAll());

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const bar = (copied: boolean) => <DetailActions actions={communityLinkActions('fr', { copied, onCopy: noop, onCode: noop, onShare: noop })} />;
const row = (copied: boolean) => <CopyRowAction language="fr" label="Copier le lien" tint="var(--color-ios-brand)" copied={copied} onCopy={noop} />;

describe('copier : le glyphe devient une coche, et la coche rebondit', () => {
  test('sur la fiche du lien', async () => {
    const host = await mounter.mount(bar(false));
    const copy = () => host.querySelector('[data-detail-action="copy"]');
    expect(copy()?.innerHTML).not.toContain(CHECK_PATH);
    await mounter.rerender(host, bar(true));
    expect(copy()?.innerHTML).toContain(CHECK_PATH);
    expect(copy()?.querySelector('.kit-toggle-pop')).not.toBeNull();
  });

  test('sur la ligne de la liste', async () => {
    const host = await mounter.mount(row(false));
    await mounter.rerender(host, row(true));
    expect(host.innerHTML).toContain(CHECK_PATH);
    expect(host.querySelector('.kit-toggle-pop')).not.toBeNull();
  });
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
