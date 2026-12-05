import { beforeAll, describe, expect, test } from 'bun:test';

import { COMMUNITY_LINKS_QUERY_KEY, type CommunityLink } from '@/lib/api/community-links';
import { appQueryClient } from '@/lib/api/query-client';
import { loadLinkFamiliesCatalog } from '@/lib/i18n-link-families-catalog';
import { communityFixture, setupCommunityScreenTests, tick } from '@/test-support/community-screen-harness';
import type { RoutedReply } from '@/test-support/routed-transport';

const { mounter, mountAt } = setupCommunityScreenTests();

beforeAll(async () => {
  await loadLinkFamiliesCatalog('fr');
});

const link: CommunityLink = {
  id: 'm-club',
  name: 'Club des polyglottes',
  identifier: 'mshy_club',
  avatar: null,
  isPrivate: false,
  role: 'admin',
  memberCount: 12,
  createdAt: null,
  joinLinkPaused: false,
};

const pauseAnswer = (ok: boolean): RoutedReply => (req) =>
  req.method === 'PUT' ? (ok ? { ok: true, data: { joinLinkPausedAt: '2026-12-05T10:00:00.000Z' } } : { ok: false, status: 500, error: 'panne' }) : undefined;

const open = (replies: readonly RoutedReply[] = []) =>
  mountAt({
    url: '/links/communities/m-club',
    community: communityFixture(),
    ready: '[data-community-link-active]',
    replies,
    seed: () => appQueryClient.setQueryData(COMMUNITY_LINKS_QUERY_KEY, [link]),
  });

const pill = (host: ParentNode) => host.querySelector('[data-links-announcement]');

describe('la fiche du lien d’une communauté', () => {
  test('la page s’appelle « Lien de communauté » ; le nom de la communauté n’est dit qu’une fois', async () => {
    const { host } = await open();
    expect(host.querySelector('h1')?.textContent).toBe('Lien de communauté');
    expect(host.textContent?.split('Club des polyglottes').length).toBe(2);
  });

  test('une pause réussie ne redit pas ce que la bascule montre déjà', async () => {
    const { host } = await open([pauseAnswer(true)]);
    await mounter.click(host.querySelector<HTMLElement>('[data-community-link-active] [role="switch"], [data-community-link-active]'));
    await tick();
    expect(pill(host)?.textContent).toBe('');
  });

  test('une pause refusée se dit, à l’encre d’erreur', async () => {
    const { host } = await open([pauseAnswer(false)]);
    await mounter.click(host.querySelector<HTMLElement>('[data-community-link-active] [role="switch"], [data-community-link-active]'));
    await tick();
    expect(pill(host)?.textContent).not.toBe('');
    expect(pill(host)?.getAttribute('data-announce-tone')).toBe('error');
  });
});
