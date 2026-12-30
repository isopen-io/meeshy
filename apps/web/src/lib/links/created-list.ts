import { affiliateLinkUrl, type AffiliateToken } from '@/lib/api/affiliate-tokens';
import { communityLinkUrl, type CommunityLink } from '@/lib/api/community-links';
import { trackingDisplayNameOf, trackingLinkUrl, type MyTrackingLink } from '@/lib/api/my-tracking-links';
import type { MyShareLink } from '@/lib/api/links';
import { displayNameOf, joinUrlOf } from '@/lib/links/view';

/**
 * **« LIENS CRÉÉS »** (#19341, planche `Moi-Liens`) — les quatre familles projetées en billets, du plus récent au
 * plus ancien. Pur, sans réseau. Une famille pas encore lue (`null`) ne compte pas ; un chiffre que le serveur ne sert
 * pas reste `null`, jamais zéro.
 */
export const CREATED_FAMILIES = ['share', 'tracking', 'community', 'affiliate'] as const;
export type CreatedFamily = (typeof CREATED_FAMILIES)[number];
export type CreatedLinkFilter = 'all' | CreatedFamily;

export type CreatedLinkTarget =
  | { readonly to: 'shareLink'; readonly params: { readonly link: string } }
  | { readonly to: 'myTrackingLink'; readonly params: { readonly token: string } }
  | { readonly to: 'communityLink'; readonly params: { readonly community: string } }
  | { readonly to: 'affiliateLinks' };

export type CreatedLinkTicket = {
  readonly family: CreatedFamily;
  readonly id: string;
  readonly title: string;
  readonly url: string;
  readonly isActive: boolean;
  readonly figure: number | null;
  readonly maxUses: number | null;
  readonly expiresAt: string | null;
  readonly createdAt: string | null;
  readonly target: CreatedLinkTarget;
};

export type CreatedLinkSources = {
  readonly share: readonly MyShareLink[] | null;
  readonly tracking: readonly MyTrackingLink[] | null;
  readonly community: readonly CommunityLink[] | null;
  readonly affiliate: readonly AffiliateToken[] | null;
};

const ofShare = (origin: string) => (link: MyShareLink): CreatedLinkTicket => ({
  family: 'share',
  id: link.linkId,
  title: displayNameOf(link),
  url: joinUrlOf(link, origin),
  isActive: link.isActive,
  figure: link.currentUses,
  maxUses: link.maxUses,
  expiresAt: link.expiresAt,
  createdAt: link.createdAt,
  target: { to: 'shareLink', params: { link: link.linkId } },
});

const ofTracking = (origin: string) => (link: MyTrackingLink): CreatedLinkTicket => ({
  family: 'tracking',
  id: link.token,
  title: trackingDisplayNameOf(link),
  url: trackingLinkUrl(origin, link.token),
  isActive: link.isActive,
  figure: link.totalClicks,
  maxUses: null,
  expiresAt: link.expiresAt,
  createdAt: link.createdAt,
  target: { to: 'myTrackingLink', params: { token: link.token } },
});

const ofCommunity = (origin: string) => (link: CommunityLink): CreatedLinkTicket => ({
  family: 'community',
  id: link.id,
  title: link.name,
  url: communityLinkUrl(origin, link.identifier),
  isActive: !link.joinLinkPaused,
  figure: link.memberCount,
  maxUses: null,
  expiresAt: null,
  createdAt: link.createdAt,
  target: { to: 'communityLink', params: { community: link.id } },
});

const ofAffiliate = (origin: string) => (token: AffiliateToken): CreatedLinkTicket => ({
  family: 'affiliate',
  id: token.id,
  title: token.name,
  url: affiliateLinkUrl(origin, token.token),
  isActive: token.isActive,
  figure: token.referrals,
  maxUses: token.maxUses,
  expiresAt: token.expiresAt,
  createdAt: token.createdAt,
  target: { to: 'affiliateLinks' },
});

const createdTime = ({ createdAt }: CreatedLinkTicket): number => (createdAt === null ? Number.NEGATIVE_INFINITY : Date.parse(createdAt));

const byRecency = (a: CreatedLinkTicket, b: CreatedLinkTicket): number => {
  const [left, right] = [createdTime(a), createdTime(b)];
  return left === right ? 0 : right > left ? 1 : -1;
};

export function buildCreatedList(sources: CreatedLinkSources, filter: CreatedLinkFilter, origin: string): readonly CreatedLinkTicket[] {
  const all: readonly CreatedLinkTicket[] = [
    ...(sources.share ?? []).map(ofShare(origin)),
    ...(sources.tracking ?? []).map(ofTracking(origin)),
    ...(sources.community ?? []).map(ofCommunity(origin)),
    ...(sources.affiliate ?? []).map(ofAffiliate(origin)),
  ].sort(byRecency);
  return filter === 'all' ? all : all.filter((ticket) => ticket.family === filter);
}
