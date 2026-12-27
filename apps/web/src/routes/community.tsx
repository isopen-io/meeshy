import { useInfiniteQuery, useQuery, type InfiniteData } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand/react';

import { LiveAnnouncement } from '@/components/live-announcement';
import { ApiError } from '@/lib/api/client';
import {
  COMMUNITIES_QUERY_PREFIX,
  communityConversationsQueryOptions,
  communityQueryOptions,
  type CommunityPage,
} from '@/lib/api/communities';
import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import { performJoinCommunity, performLeaveCommunity } from '@/lib/api/community-actions';
import { reportCommunity } from '@/lib/api/reports';
import { canEditSettingsOf } from '@/lib/api/community-settings';
import { sessionStore } from '@/lib/api/session';
import { subscribeInviteStatus } from '@/lib/communities/invite-status';
import { arrivesThroughLink, canAddConversationsTo, canInviteOf, canPublishIn, canReportCommunity, findCachedCommunity, membershipActionOf, membershipNoticeOf } from '@/lib/communities/view';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { useParams, useSearch } from '@/lib/router';
import { useKernelLinkDoor } from '@/lib/view/use-kernel-link-door';
import { useLiveAnnouncer } from '@/lib/view/use-live-announcer';
import { useLoadMoreSentinel } from '@/lib/view/use-load-more-sentinel';
import {
  BackLink,
  COMMUNITIES_HEADER_HEIGHT,
  CommunitiesLoadError,
  CommunitiesOfflineNotice,
  CommunityConversationRow,
  CommunityConversationsEmpty,
  CommunityConversationsSection,
  CommunityDetailSkeleton,
  CommunityHero,
  CommunityRefused,
  CommunityRowsSkeleton,
} from '@/routes/communities-parts';
import { CommunityActionTiles, CommunityMoreButton, CommunityStats } from '@/routes/community-detail-parts';
import { CommunityMembershipAction, type MembershipFailure, type MembershipGesture } from '@/routes/community-membership';
import { CommunityDetailPages, CommunityDetailTabs, CommunityPostsSuspense, type CommunityDetailTab } from '@/routes/community-tabs';
import { href, navigate } from '@/routes/route-table';

/**
 * **UNE COMMUNAUTÉ** (#6364) — miroir `CommunityDetailView.swift` : bannière et
 * avatar qui la chevauche, nom, description, confidentialité, compteurs, puis
 * ses conversations — chacune ouvre son fil, comme `onSelectConversation`.
 *
 * **Cache d'abord.** Ouverte depuis la liste, elle se peint AVEC la carte déjà
 * reçue (`initialData`) et se revalide en fond ; ouverte juste après sa
 * création, le geste a déjà écrit son détail. Le squelette n'est dessiné que
 * par un lien direct sur un cache vide.
 *
 * **Rejoindre** (#6378) est une tuile de la rangée, à droite de « Membres »,
 * et **Quitter** une bande sous elle, selon le rôle que le détail SERT au
 * lecteur (`membershipActionOf`), avec retour arrière (`community-actions.ts`).
 * Quitter, confirmé, ramène à la liste — comme iOS ferme l'écran — où la carte
 * a déjà disparu.
 *
 * **« Membres »** (#6375) mène à la liste servie (`community-members.tsx`).
 *
 * **« Inviter »** (#6376) POUSSE l'écran d'invitation
 * (`community-invite-screen.tsx`, #18318 N5), comme la route iOS, pour qui la passerelle l'accepte (`canInviteOf`) : un membre d'une
 * communauté publique, un administrateur ou un modérateur d'une privée.
 *
 * **« Réglages »** (#6377) mène, au créateur seul, à `community-settings.tsx`.
 *
 * **« Ajouter une conversation »** (#21932) ouvre, à l'administrateur et au
 * créateur, la feuille `community-add-conversation.tsx` — par sa tuile, à
 * place stable (l'état vide ne la redouble pas, D-11), comme `AddChannelSheet` d'iOS. Son
 * bilan, comme celui d'une invitation, passe par la pastille du kit
 * (`LiveAnnouncement`), à l'encre d'erreur quand l'ajout est refusé.
 *
 * **Deux onglets, Conversations et Publications** (#6379), comme le
 * `Picker(.segmented)` d'iOS. L'onglet Publications (`community-posts.tsx`) est
 * chargé à la demande : la même carte que le Flux, servie par la passerelle
 * selon ce que le lecteur peut lire de la communauté.
 *
 * **Ce que l'écran ne montre pas** — loi 4, un contrôle n'existe que s'il a un
 * effet : le cœur « Réagir à la communauté » d'iOS n'a aucun effet, là-bas non
 * plus, et « Créer un post » n'y est pas câblé.
 *
 * **Arrivé par le lien** (`?via=link`, #20330) : rejoindre envoie `via:
 * 'link'`, et un lien qu'un intendant a mis en pause se dit sous le geste —
 * avant lui quand le détail sert `joinLinkPaused`, au refus
 * `COMMUNITY_LINK_PAUSED` sinon (`membershipNoticeOf`).
 *
 * **« Plus »** (#21975), en haut à droite sur la bannière, mène à « Signaler
 * la communauté » pour tout lecteur sauf le créateur (`canReportCommunity`,
 * la règle de #21973), et à « Ajouter au Kernel » (#26059), qui en garde le
 * lien — feuilles chargées à la demande (`community-report.tsx`).
 *
 * 403 et 404 rendent le MÊME refus (D-6) : un identifiant ne dit pas si une
 * communauté privée existe.
 */

const CommunityAddConversationSheet = lazy(() => import('@/routes/community-add-conversation'));
const CommunityPostsPanel = lazy(() => import('@/routes/community-posts'));
const CommunityMoreSheet = lazy(() => import('@/routes/community-report'));

const JOIN_FAILURE = { refused: 'refused', cooldown: 'cooldown', linkPaused: 'linkPaused', offline: 'offline', error: 'join' } as const satisfies Readonly<Record<string, MembershipFailure>>;

const ROW_SEPARATOR = '1px solid color-mix(in srgb, var(--color-ios-ink-3) 18%, transparent)';

export default function CommunityScreen() {
  const { community: communityId } = useParams<'/communities/$community'>();
  const language = currentInterfaceLanguage();
  const online = useOnline();
  const signedIn = useStore(sessionStore, (state) => state.session.status === 'authenticated');
  const viewerId = useStore(sessionStore, (state) => (state.session.status === 'authenticated' ? state.session.user.id : null));
  const [membershipPending, setMembershipPending] = useState<MembershipGesture | null>(null);
  const [membershipFailure, setMembershipFailure] = useState<MembershipFailure | null>(null);
  const [addingConversation, setAddingConversation] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [tab, setTab] = useState<CommunityDetailTab>('channels');
  const announcer = useLiveAnnouncer();
  const { announce } = announcer;
  const kernel = useKernelLinkDoor();
  useEffect(() => (signedIn ? kernel.prepare() : undefined), [signedIn, communityId]);
  useEffect(() => subscribeInviteStatus(communityId, (status) => announce(status)), [communityId, announce]);
  const [search] = useSearch();
  const throughLink = arrivesThroughLink(search);
  const enabled = apiDeps.source === 'fixtures' || signedIn;

  const detail = useQuery(
    {
      ...communityQueryOptions(apiDeps, communityId),
      enabled,
      staleTime: 0,
      initialData: () =>
        findCachedCommunity(
          appQueryClient.getQueriesData<InfiniteData<CommunityPage, number>>({ queryKey: [...COMMUNITIES_QUERY_PREFIX, 'list'] }).map(([, data]) => data),
          communityId,
        ),
    },
    appQueryClient,
  );
  const community = detail.data;

  const conversations = useInfiniteQuery(
    { ...communityConversationsQueryOptions(apiDeps, community?.id ?? communityId), enabled: enabled && community !== undefined },
    appQueryClient,
  );

  const scroller = useRef<HTMLElement | null>(null);
  const rows = conversations.data?.pages.flatMap((page) => page.conversations) ?? null;
  const sentinel = useLoadMoreSentinel({
    root: scroller,
    rootMargin: '0px 0px 240px 0px',
    enabled: tab === 'channels' && conversations.hasNextPage && !conversations.isFetchingNextPage && !conversations.isFetchNextPageError,
    onReach: () => void conversations.fetchNextPage(),
  });

  const actionDeps = { ...apiDeps, queryClient: appQueryClient, isOnline: () => navigator.onLine };
  const changeMembership = async (gesture: 'join' | 'leave') => {
    if (community === undefined || membershipPending !== null) return;
    setMembershipPending(gesture);
    setMembershipFailure(null);
    if (gesture === 'join') {
      const outcome = await performJoinCommunity({ community, deps: actionDeps, ...(throughLink ? { via: 'link' as const } : {}) });
      setMembershipPending(null);
      if (outcome.status !== 'joined' && outcome.status !== 'requested') setMembershipFailure(JOIN_FAILURE[outcome.status]);
      return;
    }
    const outcome = await performLeaveCommunity({ community, deps: actionDeps });
    setMembershipPending(null);
    if (outcome.status === 'left') {
      navigate(href('communities'), true);
      return;
    }
    setMembershipFailure(outcome.status === 'offline' ? 'offline' : 'leave');
  };

  const canReport = community !== undefined && canReportCommunity(community, viewerId);
  const membershipAction = community === undefined ? 'none' : membershipActionOf(community, viewerId);
  const addConversation = community !== undefined && canAddConversationsTo(community, viewerId) ? () => setAddingConversation(true) : null;
  const refused = detail.error instanceof ApiError && (detail.error.status === 403 || detail.error.status === 404);

  const conversationBody =
    rows === null ? (
      conversations.isError ? (
        <CommunitiesLoadError language={language} title="community.detail.error.title" onRetry={() => void conversations.refetch()} />
      ) : (
        <CommunityRowsSkeleton />
      )
    ) : rows.length === 0 ? (
      <CommunityConversationsEmpty language={language} />
    ) : (
      <ul>
        {rows.map((conversation, index) => (
          <li key={conversation.id} style={index === 0 ? undefined : { borderTop: ROW_SEPARATOR }}>
            <CommunityConversationRow language={language} conversation={conversation} />
          </li>
        ))}
        {conversations.hasNextPage ? <li ref={sentinel.observe} aria-hidden="true" style={{ height: 1 }} /> : null}
      </ul>
    );

  return (
    <div className="relative flex h-dvh flex-col overflow-hidden">
      <main id="contenu" ref={scroller} className="flex-1 overflow-y-auto pb-safe">
        {community === undefined ? (
          <div
            className="mx-auto grid max-w-xl gap-4 px-4 pb-24"
            style={{ paddingTop: `calc(env(safe-area-inset-top) + ${COMMUNITIES_HEADER_HEIGHT}px)` }}
          >
            {online ? null : <CommunitiesOfflineNotice language={language} scope="community" />}
            {refused ? (
              <CommunityRefused language={language} />
            ) : detail.isError ? (
              <CommunitiesLoadError language={language} title="community.detail.error.title" onRetry={() => void detail.refetch()} />
            ) : (
              <CommunityDetailSkeleton language={language} />
            )}
          </div>
        ) : (
          <>
            <CommunityHero language={language} community={community} />
            <div className="mx-auto grid max-w-xl gap-5 px-4 pb-24 pt-5">
              {online ? null : <CommunitiesOfflineNotice language={language} scope="community" />}
              <CommunityStats language={language} community={community} />
              <CommunityActionTiles
                language={language}
                communityId={community.id}
                onInvite={canInviteOf(community) ? () => navigate(href('communityInvite', { community: community.id })) : null}
                onAddConversation={addConversation}
                canEditSettings={canEditSettingsOf(community, viewerId)}
                membership={{ action: membershipAction, pending: membershipPending, online, onJoin: () => void changeMembership('join') }}
              />
              <CommunityMembershipAction
                language={language}
                action={membershipAction}
                pending={membershipPending}
                online={online}
                failure={membershipNoticeOf({ action: membershipAction, throughLink, community, failure: membershipFailure })}
                retryAt={community.viewerJoinRetryAt ?? null}
                community={community}
                onLeave={() => void changeMembership('leave')}
              />
              <CommunityDetailTabs language={language} selected={tab} onSelect={setTab} />
              <CommunityDetailPages language={language} selected={tab}>
                {(shown) =>
                  shown === 'channels' ? (
                    <CommunityConversationsSection>{conversationBody}</CommunityConversationsSection>
                  ) : (
                    <CommunityPostsSuspense language={language}>
                      <CommunityPostsPanel language={language} communityId={community.id} online={online} scroller={scroller} canPublish={canPublishIn(community, viewerId)} />
                    </CommunityPostsSuspense>
                  )
                }
              </CommunityDetailPages>
            </div>
          </>
        )}
      </main>
      {addingConversation && community !== undefined ? (
        <Suspense fallback={null}>
          <CommunityAddConversationSheet
            community={community}
            deps={actionDeps}
            language={language}
            onClose={() => setAddingConversation(false)}
            onDone={(status, tone) => announce(status, tone)}
          />
        </Suspense>
      ) : null}
      {moreOpen && community !== undefined ? (
        <Suspense fallback={null}>
          <CommunityMoreSheet
            community={community}
            language={language}
            report={canReport ? (reason) => reportCommunity({ communityId: community.id, reason, deps: apiDeps }) : null}
            keep={kernel.door === null ? null : { label: kernel.door.label, run: () => kernel.door?.keep({ kind: 'community', id: community.id }, community.name) }}
            onClose={() => setMoreOpen(false)}
            onSettled={(text, tone) => announce(text, tone)}
          />
        </Suspense>
      ) : null}
      <LiveAnnouncement text={announcer.text} tone={announcer.tone} marker="communityDetail" />
      {canReport || (community !== undefined && kernel.door !== null) ? (
        <div className="absolute end-0 top-0 px-2 pt-safe">
          <div className="pt-2.5">
            <CommunityMoreButton language={language} onOpen={() => setMoreOpen(true)} />
          </div>
        </div>
      ) : null}
      <div className="absolute start-0 top-0 px-2 pt-safe">
        <div className="pt-2.5">
          <BackLink to="communities" label={translate(language, 'community.detail.back')} overMedia={community !== undefined} />
        </div>
      </div>
    </div>
  );
}
