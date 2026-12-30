import { lazy, memo, Suspense, useCallback, type ReactNode } from 'react';

import { colorForName } from '@meeshy/shared/utils/conversation-colors';

import { Avatar } from '@/components/avatar';
import { MeeshyAvatarGroup } from '@/components/kit/meeshy-avatar-group';
import { MeeshyGroupCard } from '@/components/kit/meeshy-group-card';
import { MeeshyMediaGrid, type MeeshyMediaGridItem } from '@/components/kit/meeshy-media-grid';
import { MeeshySkeleton } from '@/components/kit/meeshy-skeleton';
import { MeeshySectionHeader } from '@/components/kit/meeshy-section-header';
import { attachmentSrc } from '@/lib/api/media-url';
import type { InCommonCommunity, InCommonFriend, InCommonMedia } from '@/lib/api/in-common';
import { communityAccent } from '@/lib/communities/view';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { friendLeadOf, type InCommonDigest, type InCommonFigure } from '@/lib/profile/in-common';
import { initialsOf } from '@/lib/view/conversation';
import { href, Link, navigate } from '@/routes/route-table';

/**
 * **« EN COMMUN » SUR LA VITRINE D'UN AUTRE** (#19343, planche `Autre-Commun`) — miroir de `ProfileInCommonSection`
 * (`packages/MeeshySDK/Sources/MeeshyUI/Profile/ProfileInCommonSection.swift`) : le résumé, puis nos communautés (K43),
 * nos amis (K48), notre histoire (K53, #20538) et nos médias (K49). Une partie que le cercle commun ferme ne se montre pas (#19674) et ne compte
 * pas ; « rien en commun » ne se dit qu'une fois tout connu, avec le premier message pour sortie quand on peut écrire.
 *
 * Aucune présence : ce n'est pas la fiche d'un autre qui dit qui, parmi nos amis, est en ligne.
 */

/* La frise et le pas-à-pas du kit ne se chargent que si une histoire est servie. */
const ProfileHistorySection = lazy(() => import('@/routes/user-profile-history').then((m) => ({ default: m.ProfileHistorySection })));

const SUMMARY_KEY = {
  conversations: { one: 'userProfile.inCommon.summary.conversationsOne', many: 'userProfile.inCommon.summary.conversations' },
  communities: { one: 'userProfile.inCommon.summary.communitiesOne', many: 'userProfile.inCommon.summary.communities' },
  friends: { one: 'userProfile.inCommon.summary.friendsOne', many: 'userProfile.inCommon.summary.friends' },
} as const satisfies Readonly<Record<InCommonFigure['kind'], { readonly one: string; readonly many: string }>>;

const summaryOf = (language: InterfaceLanguage, figure: InCommonFigure): string =>
  translate(language, SUMMARY_KEY[figure.kind][figure.count === 1 ? 'one' : 'many'], { count: String(figure.count) });

const FRIEND_ROWS = 3;
const COMMUNITY_CARD_WIDTH = 148;

function CommunityCard({ language, community }: { readonly language: InterfaceLanguage; readonly community: InCommonCommunity }) {
  const open = useCallback(() => navigate(href('community', { community: community.id })), [community.id]);
  return (
    <li data-in-common-community={community.id} className="shrink-0" style={{ width: COMMUNITY_CARD_WIDTH }}>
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
          {community.memberCount === null ? null : (
            <span className="text-xs" style={{ color: 'var(--color-ios-ink-2)' }}>
              {translate(language, 'userProfile.inCommon.members', { count: String(community.memberCount) })}
            </span>
          )}
        </span>
      </MeeshyGroupCard>
    </li>
  );
}

function Communities({ language, communities, total }: { readonly language: InterfaceLanguage; readonly communities: readonly InCommonCommunity[]; readonly total: number }) {
  return (
    <section data-in-common-communities="" className="grid gap-3">
      <MeeshySectionHeader title={translate(language, 'userProfile.inCommon.communities')} count={total} level={3} />
      <ul className="scrollbar-none -mx-4 flex gap-3 overflow-x-auto px-4">
        {communities.map((community) => (
          <CommunityCard key={community.id} language={language} community={community} />
        ))}
      </ul>
    </section>
  );
}

const friendName = (friend: InCommonFriend): string => friend.displayName ?? friend.username;

function friendSentence(language: InterfaceLanguage, friends: readonly InCommonFriend[], total: number): string {
  const lead = friendLeadOf(friends, total);
  const names = new Intl.ListFormat(language, { style: 'long', type: 'conjunction' }).format(lead.names);
  if (lead.others === 0) return names;
  const listed = lead.names.join(', ');
  return lead.others === 1
    ? translate(language, 'userProfile.inCommon.friendsOne', { names: listed })
    : translate(language, 'userProfile.inCommon.friendsMany', { names: listed, count: String(lead.others) });
}

function FriendAvatar({ friend, size }: { readonly friend: InCommonFriend; readonly size: number }) {
  const name = friendName(friend);
  return (
    <Avatar initials={initialsOf(name)} color={colorForName(name)} size={size} name={name} redundant {...(friend.avatar === null ? {} : { src: attachmentSrc(friend.avatar) })} />
  );
}

function Friends({ language, friends, total }: { readonly language: InterfaceLanguage; readonly friends: readonly InCommonFriend[]; readonly total: number }) {
  const title = translate(language, 'userProfile.inCommon.friends');
  const sentence = friendSentence(language, friends, total);
  return (
    <section data-in-common-friends="" className="grid gap-3">
      <MeeshySectionHeader title={title} count={total} level={3} />
      <MeeshyAvatarGroup
        count={friends.length}
        layout="stack"
        size={40}
        max={4}
        summary={sentence}
        label={`${title} : ${sentence}`}
        cell={(index, size) => {
          const friend = friends[index];
          return friend === undefined ? null : <FriendAvatar friend={friend} size={size} />;
        }}
      />
      <MeeshyGroupCard layout="group">
        {friends.slice(0, FRIEND_ROWS).map((friend) => (
          <Link
            key={friend.id}
            to="userProfile"
            params={{ username: friend.username }}
            data-in-common-friend={friend.id}
            className="flex min-h-11 items-center gap-3 rounded-chip btn-press focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{ outlineColor: 'var(--color-ios-brand)' }}
          >
            <FriendAvatar friend={friend} size={32} />
            <span className="min-w-0 flex-1 truncate text-sm font-medium" style={{ color: 'var(--color-ios-ink)' }}>
              <bdi>{friendName(friend)}</bdi>
            </span>
          </Link>
        ))}
      </MeeshyGroupCard>
    </section>
  );
}

function Media({ language, media, total }: { readonly language: InterfaceLanguage; readonly media: readonly InCommonMedia[]; readonly total: number }) {
  const title = translate(language, 'userProfile.inCommon.media');
  const byId = new Map(media.map((item) => [item.id, item] as const));
  const items: readonly MeeshyMediaGridItem[] = media.map((item) => ({
    id: item.id,
    kind: 'media',
    label: item.name === '' ? translate(language, item.kind === 'image' ? 'userProfile.inCommon.photo' : 'userProfile.inCommon.video') : item.name,
  }));
  const onOpen = useCallback(
    (id: string) => {
      const item = byId.get(id);
      if (item !== undefined) navigate(href('thread', { conversation: item.conversationId }));
    },
    [byId],
  );
  return (
    <section data-in-common-media="" className="grid gap-3">
      <MeeshySectionHeader title={title} count={total} level={3} />
      {items.length === 0 ? null : (
        <MeeshyMediaGrid
          label={title}
          items={items}
          columns={3}
          onOpen={onOpen}
          content={(tile) => {
            const src = byId.get(tile.id)?.src ?? null;
            return src === null ? null : <img src={attachmentSrc(src)} alt="" loading="lazy" decoding="async" className="size-full object-cover" />;
          }}
        />
      )}
    </section>
  );
}

function Loading({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <div aria-busy="true" role="status" className="grid gap-3">
      <span className="sr-only">{translate(language, 'userProfile.inCommon.loading')}</span>
      <MeeshySkeleton shape={{ kind: 'line', widthRatio: 0.66, height: 16 }} />
      <MeeshySkeleton shape={{ kind: 'card', aspect: 4, radius: 16 }} />
    </div>
  );
}

function NothingInCommon({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <MeeshyGroupCard surface="dashed" layout="content">
      <span data-in-common-empty="" className="grid justify-items-start gap-3">
        <span className="text-sm" style={{ color: 'var(--color-ios-ink-2)' }}>
          {translate(language, 'userProfile.inCommon.empty')}
        </span>
      </span>
    </MeeshyGroupCard>
  );
}

export type ProfileInCommonSectionProps = {
  readonly language: InterfaceLanguage;
  /** `null` tant que les conversations partagées ou la réponse ne sont pas connues. */
  readonly digest: InCommonDigest | null;
  readonly children?: ReactNode;
};

export const ProfileInCommonSection = memo(function ProfileInCommonSection({ language, digest, children = null }: ProfileInCommonSectionProps) {
  const summary = digest === null || digest.figures.length === 0 ? null : digest.figures.map((figure) => summaryOf(language, figure)).join(' · ');
  return (
    <section data-in-common="" className="grid gap-4">
      <div className="grid gap-1">
        <MeeshySectionHeader title={translate(language, 'userProfile.inCommon.title')} level={2} />
        {summary === null ? null : (
          <p data-in-common-summary="" className="text-sm" style={{ color: 'var(--color-ios-ink-2)' }}>
            {summary}
          </p>
        )}
      </div>
      {digest === null ? (
        (children ?? <Loading language={language} />)
      ) : digest.isNothingInCommon ? (
        <NothingInCommon language={language} />
      ) : (
        <>
          {children}
          {digest.communities.length === 0 ? null : <Communities language={language} communities={digest.communities} total={digest.communitiesTotal} />}
          {digest.friends.length === 0 ? null : <Friends language={language} friends={digest.friends} total={digest.friendsTotal} />}
          {digest.history.length === 0 ? null : (
            <Suspense fallback={null}>
              <ProfileHistorySection language={language} steps={digest.history} />
            </Suspense>
          )}
          {digest.mediaTotal === 0 ? null : <Media language={language} media={digest.media} total={digest.mediaTotal} />}
        </>
      )}
    </section>
  );
});
