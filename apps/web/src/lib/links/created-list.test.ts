import { describe, expect, test } from 'bun:test';

import type { AffiliateToken } from '../api/affiliate-tokens';
import type { CommunityLink } from '../api/community-links';
import type { MyShareLink } from '../api/links';
import type { MyTrackingLink } from '../api/my-tracking-links';
import { buildCreatedList as build, type CreatedLinkFilter, type CreatedLinkSources } from './created-list';

const buildCreatedList = (sources: CreatedLinkSources, filter: CreatedLinkFilter) => build(sources, filter, 'https://meeshy.me');

/**
 * « LIENS CRÉÉS » DE LA FACE LIENS (#19341, planche `Moi-Liens`) — la projection
 * pure des quatre listes en billets, dans l’ordre des filtres : partage, suivi,
 * communautés, parrainage. Le filtre est un état local de l’écran : « Tous »
 * restaure la liste entière, sans jamais muter les entrées.
 */

const share = (overrides: Partial<MyShareLink> = {}): MyShareLink => ({
  id: 'l1',
  linkId: 'mshy_l1',
  identifier: null,
  name: 'Invitation',
  isActive: true,
  currentUses: 3,
  maxUses: 50,
  expiresAt: null,
  createdAt: '2026-09-10T09:00:00.000Z',
  conversationTitle: 'Équipe déploiement',
  conversationId: null,
  inactiveReason: null,
  description: null,
  policy: null,
  ...overrides,
});

const tracking = (overrides: Partial<MyTrackingLink> = {}): MyTrackingLink => ({
  token: 'rentree',
  name: 'Rentrée 2026',
  campaign: 'rentree',
  source: 'instagram',
  medium: 'social',
  originalUrl: 'https://meeshy.me/decouvrir',
  totalClicks: 1284,
  uniqueClicks: 903,
  isActive: true,
  expiresAt: null,
  createdAt: '2026-09-01T08:00:00.000Z',
  lastClickedAt: '2026-10-03T19:12:00.000Z',
  ...overrides,
});

const community = (overrides: Partial<CommunityLink> = {}): CommunityLink => ({
  id: 'cm1',
  name: 'Meeshy Paris',
  identifier: 'mshy_meeshy-paris',
  avatar: null,
  isPrivate: false,
  role: 'admin',
  memberCount: 248,
  createdAt: '2026-08-20T12:00:00.000Z',
  joinLinkPaused: false,
  ...overrides,
});

const affiliate = (overrides: Partial<AffiliateToken> = {}): AffiliateToken => ({
  id: 'aff1',
  token: 'AmisDeJC',
  name: 'Invitation amis',
  maxUses: null,
  currentUses: 14,
  referrals: 14,
  isActive: true,
  expiresAt: null,
  createdAt: '2026-08-14T09:00:00.000Z',
  ...overrides,
});

const ALL = { share: [share()], tracking: [tracking()], community: [community()], affiliate: [affiliate()] };

describe('buildCreatedList — les quatre familles', () => {
  test('« Tous » donne les quatre billets', () => {
    const tickets = buildCreatedList(ALL, 'all');
    expect(tickets.map((ticket) => ticket.family)).toEqual(['share', 'tracking', 'community', 'affiliate']);
    expect(tickets.map((ticket) => ticket.title)).toEqual(['Invitation', 'Rentrée 2026', 'Meeshy Paris', 'Invitation amis']);
    expect(tickets.map((ticket) => ticket.url)).toEqual(['https://meeshy.me/chat/mshy_l1', 'https://meeshy.me/l/rentree', 'https://meeshy.me/communities/mshy_meeshy-paris?via=link', 'https://meeshy.me/signup/affiliate/AmisDeJC']);
  });

  test('« Tous » se lit du plus récent au plus ancien ; une date absente vient en dernier', () => {
    const tickets = buildCreatedList({ share: [share({ createdAt: '2026-06-01T00:00:00.000Z' })], tracking: [tracking()], community: [community({ createdAt: null })], affiliate: [affiliate({ createdAt: '2026-10-01T00:00:00.000Z' })] }, 'all');
    expect(tickets.map((ticket) => ticket.family)).toEqual(['affiliate', 'tracking', 'share', 'community']);
  });

  test('chaque billet porte le chiffre que son serveur sert', () => {
    const tickets = buildCreatedList(ALL, 'all');
    expect(tickets.map((ticket) => ticket.figure)).toEqual([3, 1284, 248, 14]);
  });

  test('un compte absent n’est pas un zéro : la figure est `null`', () => {
    const tickets = buildCreatedList({ ...ALL, community: [community({ memberCount: null })] }, 'community');
    expect(tickets).toHaveLength(1);
    expect(tickets[0]?.figure).toBeNull();
  });

  test('un lien sans nom se nomme par son identifiant, jamais par un vide', () => {
    const tickets = buildCreatedList({ share: [share({ name: null })], tracking: [tracking({ name: null })], community: [], affiliate: [] }, 'all');
    expect(tickets.map((ticket) => ticket.title)).toEqual(['mshy_l1', 'rentree']);
  });

  test('le plafond n’est porté que quand il est servi : les jauges ne s’inventent pas', () => {
    const tickets = buildCreatedList(ALL, 'all');
    expect(tickets.map((ticket) => ticket.maxUses)).toEqual([50, null, null, null]);
    expect(buildCreatedList({ ...ALL, affiliate: [affiliate({ maxUses: 100 })] }, 'affiliate')[0]?.maxUses).toBe(100);
  });
});

describe('buildCreatedList — les cibles', () => {
  test('chaque billet ouvre le détail de son lien ; le parrainage ouvre sa liste', () => {
    const [shareTicket, trackingTicket, communityTicket, affiliateTicket] = buildCreatedList(ALL, 'all');
    expect(shareTicket?.target).toEqual({ to: 'shareLink', params: { link: 'mshy_l1' } });
    expect(trackingTicket?.target).toEqual({ to: 'myTrackingLink', params: { token: 'rentree' } });
    expect(communityTicket?.target).toEqual({ to: 'communityLink', params: { community: 'cm1' } });
    expect(affiliateTicket?.target).toEqual({ to: 'affiliateLinks' });
  });
});

describe('buildCreatedList — le filtre', () => {
  test('un filtre réduit la liste à sa famille, « Tous » la restaure', () => {
    const filters: readonly CreatedLinkFilter[] = ['share', 'tracking', 'community', 'affiliate'];
    for (const filter of filters) {
      const tickets = buildCreatedList(ALL, filter);
      expect(tickets).toHaveLength(1);
      expect(tickets[0]?.family).toBe(filter);
    }
    expect(buildCreatedList(ALL, 'all')).toHaveLength(4);
    expect(ALL.share).toHaveLength(1);
  });

  test('une famille pas encore lue ne compte pas et ne casse pas la liste', () => {
    expect(buildCreatedList({ share: null, tracking: [tracking()], community: null, affiliate: null }, 'all').map((ticket) => ticket.family)).toEqual(['tracking']);
    expect(buildCreatedList({ share: null, tracking: null, community: null, affiliate: null }, 'all')).toEqual([]);
    expect(buildCreatedList({ share: [], tracking: [], community: [], affiliate: [] }, 'all')).toEqual([]);
  });
});
