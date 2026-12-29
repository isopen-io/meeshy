import { useCallback, useState } from 'react';

import { Avatar } from '@/components/avatar';
import { MeeshyButton } from '@/components/kit/meeshy-button';
import { MeeshyGroupCard } from '@/components/kit/meeshy-group-card';
import { MeeshySectionHeader } from '@/components/kit/meeshy-section-header';
import { useProfileNextCatalog } from '@/components/profile-relation-face';
import { performJoinCommunity, type JoinCommunityOutcome } from '@/lib/api/community-actions';
import type { CommunitySummary } from '@/lib/api/communities';
import { apiDeps } from '@/lib/api/deps';
import { attachmentSrc } from '@/lib/api/media-url';
import type { OpenCommunityView, ServedAddressView } from '@/lib/api/public-profile';
import { appQueryClient } from '@/lib/api/query-client';
import { communityAccent } from '@/lib/communities/view';
import { translate } from '@/lib/i18n-catalog';
import { loadCommunityMembershipCatalog } from '@/lib/i18n-community-membership-catalog';
import { fillProfileNext, type ProfileNextCatalog } from '@/lib/i18n-profile-next-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { initialsOf } from '@/lib/view/conversation';
import { href, navigate } from '@/routes/route-table';
import { ProfileAddressesSection } from '@/routes/user-profile-addresses';

/**
 * **OÙ LA TROUVER, SUR LA VITRINE D'UN AUTRE** (#19340, planche `Autre-Liens`) — ses adresses, puis ses communautés
 * ouvertes. Tout vient de la fiche servie ; une liste absente ou vide ne laisse ni titre ni vide annoncé.
 */

export type JoinOpenCommunity = (community: OpenCommunityView) => Promise<JoinCommunityOutcome>;

/** Le geste d'une page de communauté (#6378), sur ce que la fiche sert : publique par construction (`readOpenCommunities`). */
const summaryOf = (community: OpenCommunityView): CommunitySummary => ({
  id: community.id,
  identifier: community.identifier,
  name: community.name,
  description: null,
  avatar: community.avatar,
  banner: null,
  isPrivate: false,
  createdBy: null,
  memberCount: community.memberCount,
  conversationCount: 0,
});

const joinOpenCommunity: JoinOpenCommunity = (community) =>
  performJoinCommunity({ community: summaryOf(community), deps: { ...apiDeps, queryClient: appQueryClient, isOnline: () => navigator.onLine } });

const FAILURE_KEY = {
  refused: 'community.membership.error.refused',
  cooldown: 'community.membership.error.cooldown',
  linkPaused: 'community.membership.error.linkPaused',
  offline: 'community.membership.offline',
  error: 'community.membership.error',
} as const satisfies Readonly<Record<Exclude<JoinCommunityOutcome['status'], 'joined' | 'requested'>, string>>;

type Standing = 'outside' | 'joining' | 'member' | 'requested';

const CARD_WIDTH = 168;

function OpenCommunityCard({
  language,
  catalog,
  community,
  join,
  onAnnounce,
}: {
  readonly language: InterfaceLanguage;
  readonly catalog: ProfileNextCatalog;
  readonly community: OpenCommunityView;
  readonly join: JoinOpenCommunity | null;
  readonly onAnnounce: ((message: string, tone: 'neutral' | 'error') => void) | undefined;
}) {
  const [moved, setMoved] = useState<Standing>('outside');
  const standing: Standing = community.isMember ? 'member' : moved;
  const open = useCallback(() => navigate(href('community', { community: community.id })), [community.id]);
  const onJoin = () => {
    if (join === null) return;
    setMoved('joining');
    void join(community).then(async (outcome) => {
      if (outcome.status === 'joined' || outcome.status === 'requested') {
        setMoved(outcome.status === 'joined' ? 'member' : 'requested');
        return;
      }
      setMoved('outside');
      const texts = await loadCommunityMembershipCatalog(language).catch(() => null);
      onAnnounce?.(texts === null ? translate(language, 'profile.offline.title') : texts[FAILURE_KEY[outcome.status]], 'error');
    });
  };
  const joinLabel = fillProfileNext(catalog, 'profileReach.communities.join');
  return (
    <li data-open-community={community.id} data-standing={standing} className="grid shrink-0 snap-start content-between gap-2" style={{ width: CARD_WIDTH }}>
      <MeeshyGroupCard layout="content" size="compact" onPress={open} label={community.name}>
        <span className="grid gap-2">
          <Avatar
            initials={initialsOf(community.name)}
            color={communityAccent(community.name)}
            size={44}
            name={community.name}
            redundant
            {...(community.avatar === null ? {} : { src: attachmentSrc(community.avatar) })}
          />
          <span className="line-clamp-2 text-sm font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
            <bdi>{community.name}</bdi>
          </span>
          <span className="text-xs" style={{ color: 'var(--color-ios-ink-2)' }}>
            {translate(language, 'userProfile.inCommon.members', { count: new Intl.NumberFormat(language).format(community.memberCount) })}
          </span>
        </span>
      </MeeshyGroupCard>
      {standing === 'member' || standing === 'requested' ? (
        <span role="status" className="grid min-h-11 place-items-center text-center text-caption font-semibold" style={{ color: 'var(--color-ios-ink-2)' }}>
          {fillProfileNext(catalog, standing === 'member' ? 'profileReach.communities.member' : 'profileReach.communities.requested')}
        </span>
      ) : join === null ? null : (
        <MeeshyButton title={joinLabel} accessibilityLabel={`${joinLabel}, ${community.name}`} width="fill" onPress={onJoin} isPending={standing === 'joining'} />
      )}
    </li>
  );
}

export function ProfileReachSection({
  language,
  addresses,
  openCommunities,
  join = joinOpenCommunity,
  onAnnounce,
}: {
  readonly language: InterfaceLanguage;
  readonly addresses: readonly ServedAddressView[] | undefined;
  readonly openCommunities: readonly OpenCommunityView[] | undefined;
  /** `null` : le lecteur n'a pas de compte, aucun « Rejoindre » qui n'aboutirait pas. */
  readonly join?: JoinOpenCommunity | null;
  readonly onAnnounce?: (message: string, tone: 'neutral' | 'error') => void;
}) {
  const catalog = useProfileNextCatalog(language);
  if (catalog === null) return null;
  return (
    <>
      <ProfileAddressesSection language={language} addresses={addresses} />
      {openCommunities === undefined || openCommunities.length === 0 ? null : (
        <section data-profile-open-communities="" className="grid min-w-0 gap-3" lang={language}>
          <MeeshySectionHeader title={fillProfileNext(catalog, 'profileReach.communities.title')} count={openCommunities.length} level={2} />
          <ul className="scrollbar-none -mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1">
            {openCommunities.map((community) => (
              <OpenCommunityCard key={community.id} language={language} catalog={catalog} community={community} join={join} onAnnounce={onAnnounce} />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
