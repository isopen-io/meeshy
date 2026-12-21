import { QueryClient } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';

import { scriptedGateway } from '@/test-support/scripted-transport';

import { performUpdateTrackingLink } from './link-family-actions';
import { TRACKING_LINKS_QUERY_KEY, trackingLinkPatch, updateTrackingLink, type MyTrackingLink, type TrackingLinksData } from './my-tracking-links';

const PATCH = 'PATCH /api/v1/tracking-links/rentree';

const link = (overrides: Partial<MyTrackingLink> = {}): MyTrackingLink => ({
  token: 'rentree',
  name: 'Rentrée',
  campaign: 'rentree',
  source: 'instagram',
  medium: null,
  originalUrl: 'https://meeshy.me/decouvrir',
  totalClicks: 1,
  uniqueClicks: 1,
  isActive: true,
  expiresAt: null,
  createdAt: '2026-09-01T08:00:00.000Z',
  lastClickedAt: null,
  ...overrides,
});

const draftOf = (current: MyTrackingLink) => ({
  name: current.name ?? '',
  campaign: current.campaign ?? '',
  source: current.source ?? '',
  medium: current.medium ?? '',
  expiresOn: '',
});

describe('trackingLinkPatch — seuls les champs changés partent', () => {
  test('un champ inchangé ne part pas ; vidé, il part à null ; une date part en fin de journée', () => {
    const current = link();
    expect(trackingLinkPatch(current, draftOf(current))).toEqual({});
    expect(trackingLinkPatch(current, { ...draftOf(current), name: ' Rentrée 2026 ', source: '', medium: 'story' })).toEqual({ name: 'Rentrée 2026', source: null, medium: 'story' });
    expect(trackingLinkPatch(current, { ...draftOf(current), expiresOn: '2026-12-31' }).expiresAt).toBe(new Date(2026, 11, 31, 23, 59, 59).toISOString());
  });

  test('une échéance retirée part à null', () => {
    const current = link({ expiresAt: '2026-12-31T22:59:59.000Z' });
    expect(trackingLinkPatch(current, { ...draftOf(current), expiresOn: '' })).toEqual({ expiresAt: null });
  });
});

describe('updateTrackingLink — PATCH /tracking-links/:token, même contrat', () => {
  test('envoie le seul correctif', async () => {
    const { deps, calls } = scriptedGateway({ [PATCH]: { ok: true, data: { trackingLink: {} } } });
    const result = await updateTrackingLink(deps, 'rentree', { name: 'Rentrée 2026', medium: null });
    expect(result.ok).toBe(true);
    expect(calls()).toEqual([{ method: 'PATCH', path: '/api/v1/tracking-links/rentree', body: { name: 'Rentrée 2026', medium: null } }]);
  });
});

describe('performUpdateTrackingLink — optimiste, avec retour arrière', () => {
  const seeded = (current: MyTrackingLink) => {
    const queryClient = new QueryClient();
    queryClient.setQueryData<TrackingLinksData>(TRACKING_LINKS_QUERY_KEY, { pages: [{ links: [current], nextOffset: null }], pageParams: [0] });
    return queryClient;
  };
  const nameIn = (queryClient: QueryClient) => queryClient.getQueryData<TrackingLinksData>(TRACKING_LINKS_QUERY_KEY)?.pages[0]?.links[0]?.name;

  test('accepté : la liste porte le nouveau nom', async () => {
    const queryClient = seeded(link());
    const { deps } = scriptedGateway({ [PATCH]: { ok: true, data: { trackingLink: {} } } });
    expect(await performUpdateTrackingLink({ link: link(), patch: { name: 'Neuf' }, deps: { ...deps, queryClient, isOnline: () => true } })).toBe('done');
    expect(nameIn(queryClient)).toBe('Neuf');
  });

  test('refusé : le nom d’avant revient', async () => {
    const queryClient = seeded(link());
    const { deps } = scriptedGateway({ [PATCH]: { ok: false, status: 500, error: 'boom' } });
    expect(await performUpdateTrackingLink({ link: link(), patch: { name: 'Neuf' }, deps: { ...deps, queryClient, isOnline: () => true } })).toBe('failed');
    expect(nameIn(queryClient)).toBe('Rentrée');
  });

  test('hors ligne ou sans changement : rien ne part', async () => {
    const queryClient = seeded(link());
    const { deps, calls } = scriptedGateway({});
    expect(await performUpdateTrackingLink({ link: link(), patch: { name: 'Neuf' }, deps: { ...deps, queryClient, isOnline: () => false } })).toBe('offline');
    expect(await performUpdateTrackingLink({ link: link(), patch: {}, deps: { ...deps, queryClient, isOnline: () => true } })).toBe('unchanged');
    expect(calls()).toEqual([]);
  });
});
