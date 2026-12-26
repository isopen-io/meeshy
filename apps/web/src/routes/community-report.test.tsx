import { describe, expect, test } from 'bun:test';

import { communityConversationsQueryKey } from '@/lib/api/communities';
import { appQueryClient } from '@/lib/api/query-client';
import { loadMessagePiecesCatalog } from '@/lib/i18n-message-pieces-catalog';
import { kernelOffer } from '@/lib/kernel/kernel-offer';
import { communityFixture, setupCommunityScreenTests, tick } from '@/test-support/community-screen-harness';
import type { RoutedReply } from '@/test-support/routed-transport';

/**
 * SIGNALER UNE COMMUNAUTÉ DEPUIS SON DÉTAIL (#21975) — miroir du menu « … »
 * d'Android (#21976) : « Plus » s'offre à tout lecteur sauf le créateur, et
 * mène à « Signaler la communauté », puis aux motifs du signalement d'un
 * compte. Choisir un motif envoie ; l'issue se dit dans la pastille du kit.
 */

const { mounter, mountAt, waitFor } = setupCommunityScreenTests();

const seed = () => appQueryClient.setQueryData(communityConversationsQueryKey('m-club'), { pages: [{ conversations: [], nextOffset: null }], pageParams: [0] });

const replyReport =
  (reply: { readonly ok: true; readonly data: unknown } | { readonly ok: false; readonly status: number; readonly error: string }): RoutedReply =>
  (req) =>
    req.method === 'POST' && req.path.endsWith('/reports') ? reply : undefined;

const openAsMember = (replies: readonly RoutedReply[] = []) =>
  mountAt({
    url: '/communities/m-club',
    community: communityFixture({ createdBy: 'u-autre', viewerRole: 'member' }),
    ready: '[data-community-tiles]',
    replies,
    seed,
  });

const reportThrough = async (host: HTMLElement, reason: string) => {
  await mounter.click(host.querySelector<HTMLElement>('[data-community-more]'));
  await mounter.click(await waitFor(document, '[data-community-report-open]'));
  await mounter.click(await waitFor(document, `[data-report-reason="${reason}"]`));
  await tick();
};

describe('« Plus » s’offre à qui peut signaler', () => {
  test('un membre voit « Plus » ; le créateur non', async () => {
    const asMember = await openAsMember();
    expect(asMember.host.querySelector('[data-community-more]')?.getAttribute('aria-label')).toBe('Plus');
    mounter.unmountAll();
    const asCreator = await mountAt({ url: '/communities/m-club', community: communityFixture(), ready: '[data-community-tiles]', seed });
    expect(asCreator.host.querySelector('[data-community-more]')).toBeNull();
  });
});

describe('le signalement part avec son motif, et son issue se dit', () => {
  test('choisir un motif envoie le signalement de la communauté et le dit envoyé', async () => {
    const { host, calls } = await openAsMember([replyReport({ ok: true, data: {} })]);
    await reportThrough(host, 'harassment');
    const sent = calls().find((call) => call.method === 'POST');
    expect(sent?.body).toEqual({ reportedType: 'community', reportedEntityId: 'm-club', reportType: 'harassment' });
    expect(document.querySelector('[data-report-reason]')).toBeNull();
    const pill = host.querySelector('[data-community-detail-announce]');
    expect(pill?.textContent).toBe('Signalement envoyé');
  });

  test('un 404 se dit « introuvable », sans dire pourquoi', async () => {
    const { host } = await openAsMember([replyReport({ ok: false, status: 404, error: 'Introuvable' })]);
    await reportThrough(host, 'spam');
    const pill = host.querySelector('[data-community-detail-announce]');
    expect(pill?.textContent).toBe('Cette communauté est introuvable.');
    expect(pill?.getAttribute('data-announce-tone')).toBe('error');
  });

  test('la feuille des motifs porte le titre de la communauté', async () => {
    const { host } = await openAsMember();
    await mounter.click(host.querySelector<HTMLElement>('[data-community-more]'));
    await mounter.click(await waitFor(document, '[data-community-report-open]'));
    await waitFor(document, '[data-report-reason]');
    expect(document.body.textContent).toContain('Pourquoi signalez-vous cette communauté ?');
  });
});

describe('« Ajouter au Kernel » garde le lien de la communauté (#26059)', () => {
  test('devant une passerelle qui prend les liens, « Plus » s’offre aussi au créateur, sans « Signaler »', async () => {
    const { prepare, keepsLinks } = kernelOffer;
    Object.assign(kernelOffer, { prepare: async () => undefined, keepsLinks: () => true });
    await loadMessagePiecesCatalog('fr');
    try {
      const { host } = await mountAt({ url: '/communities/m-club', community: communityFixture(), ready: '[data-community-more]', seed });
      await mounter.click(host.querySelector<HTMLElement>('[data-community-more]'));
      expect((await waitFor(document, '[data-community-keep]'))?.textContent).toBe('Ajouter au Kernel');
      expect(document.querySelector('[data-community-report-open]')).toBeNull();
    } finally {
      Object.assign(kernelOffer, { prepare, keepsLinks });
    }
  });
});
