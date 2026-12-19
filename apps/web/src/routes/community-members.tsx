import { useInfiniteQuery, useQuery, type InfiniteData } from '@tanstack/react-query';
import { lazy, Suspense, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand/react';

import { ChromeActionDisc, CHROME_ACTION_HIT_CLASS } from '@/components/chrome-action';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { LiveAnnouncement } from '@/components/live-announcement';
import { PullIndicator } from '@/components/pull-indicator';
import { Glyph } from '@/components/glyph';
import { ApiError } from '@/lib/api/client';
import { COMMUNITIES_QUERY_PREFIX, communityQueryOptions, type CommunityPage } from '@/lib/api/communities';
import { performDecideJoinRequest, type JoinRequestOutcome } from '@/lib/api/community-join-request-actions';
import { communityJoinRequestsQueryOptions, isCommunityStewardOf, type CommunityJoinRequest, type JoinRequestDecision } from '@/lib/api/community-join-requests';
import { performChangeMemberRole, performRemoveMember, type MemberGestureOutcome } from '@/lib/api/community-member-actions';
import { communityMembersQueryOptions, memberGesturesOf, memberSectionsOf, type CommunityMember, type CommunityMemberRole } from '@/lib/api/community-members';
import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { canInviteOf, findCachedCommunity } from '@/lib/communities/view';
import { translate } from '@/lib/i18n-catalog';
import { translateMembership } from '@/lib/i18n-community-membership-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { useParams } from '@/lib/router';
import { ExitPresence } from '@/lib/view/exit-presence';
import { returnToOrigin } from '@/lib/view/header-back';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';
import { useListReorderFlip } from '@/lib/view/list-reorder-flip';
import { useLiveAnnouncer } from '@/lib/view/use-live-announcer';
import { PULL_THRESHOLD, pullTransform } from '@/lib/view/pull-to-refresh';
import { useLoadMoreSentinel } from '@/lib/view/use-load-more-sentinel';
import { usePullToRefresh } from '@/lib/view/use-pull-to-refresh';
import { COMMUNITIES_HEADER_HEIGHT, CommunitiesOfflineNotice, CommunityRefused } from '@/routes/communities-parts';
import { JoinRequestsSection } from '@/routes/community-join-requests-parts';
import { MemberRow, MemberSection, MembersEmpty, MembersInviteAction, MembersLoadError, MembersSkeleton } from '@/routes/community-members-parts';
import { Link } from '@/routes/route-table';
import { PRESS_FEEDBACK } from '@/lib/view/press-feedback';

/**
 * **LES MEMBRES D'UNE COMMUNAUTÉ** (#6375) — miroir `Route.communityMembers`
 * (`CommunityMembersView` → `CommunityMembersScreen`, iOS) : les membres
 * ACTIFS, rangés par rôle, paginés au défilement ; un administrateur change le
 * rôle d'un membre ou le retire.
 *
 * **Cache d'abord.** La fiche vient du cache (le détail ou la liste qui y a
 * mené) et le titre se peint aussitôt ; la liste se lit de son propre cache
 * persisté, revalidée en fond. Le squelette n'apparaît que sur un cache vide.
 *
 * **Ce que le lecteur peut faire se lit dans ce que la passerelle SERT** : son
 * rôle (`currentUserRole` du détail, #6378), jamais une ligne qu'il aurait
 * trouvée dans la page chargée (iOS le déduisait ainsi, et un administrateur
 * arrivé en 31e position perdait son menu). Les gestes sont optimistes, avec
 * retour arrière (`community-member-actions.ts`) ; le retrait est confirmé.
 *
 * **Les demandes en attente** (#19871) ouvrent l'écran pour l'intendant seul
 * (`isCommunityStewardOf`) : la liste n'est même pas demandée à un autre
 * lecteur, à qui la passerelle répondrait 404. Accepter et refuser sont
 * optimistes (`community-join-request-actions.ts`) ; refuser est confirmé,
 * parce que le demandeur ne pourra pas redemander avant sept jours.
 *
 * 403 et 404 rendent le MÊME refus que le détail (D-6).
 */


const FAILURE_KEY = {
  refused: 'community.members.refused',
  offline: 'community.membership.offline',
  error: 'community.membership.error',
} as const;

type GestureFailure = keyof typeof FAILURE_KEY;

const failureOf = (outcome: MemberGestureOutcome): GestureFailure | null =>
  outcome.status === 'refused' || outcome.status === 'offline' || outcome.status === 'error' ? outcome.status : null;

const requestFailureOf = (outcome: JoinRequestOutcome): GestureFailure | null =>
  outcome.status === 'offline' || outcome.status === 'error' ? outcome.status : null;

const CommunityInviteSheet = lazy(() => import('@/routes/community-invite'));

export default function CommunityMembersScreen() {
  const { community: communityId } = useParams<'/communities/$community/members'>();
  const language = currentInterfaceLanguage();
  const online = useOnline();
  const signedIn = useStore(sessionStore, (state) => state.session.status === 'authenticated');
  const viewerId = useStore(sessionStore, (state) => (state.session.status === 'authenticated' ? state.session.user.id : null));
  const enabled = apiDeps.source === 'fixtures' || signedIn;
  const [expanded, setExpanded] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ readonly targetId: string; readonly failure: GestureFailure } | null>(null);
  const [removing, setRemoving] = useState<CommunityMember | null>(null);
  const [rejecting, setRejecting] = useState<CommunityJoinRequest | null>(null);
  const [deciding, setDeciding] = useState<ReadonlySet<string>>(new Set());
  const [inviting, setInviting] = useState(false);
  const announcer = useLiveAnnouncer();

  const detail = useQuery(
    {
      ...communityQueryOptions(apiDeps, communityId),
      enabled,
      initialData: () =>
        findCachedCommunity(
          appQueryClient.getQueriesData<InfiniteData<CommunityPage, number>>({ queryKey: [...COMMUNITIES_QUERY_PREFIX, 'list'] }).map(([, data]) => data),
          communityId,
        ),
    },
    appQueryClient,
  );
  const community = detail.data;

  const members = useInfiniteQuery(
    { ...communityMembersQueryOptions(apiDeps, community?.id ?? communityId), enabled: enabled && community !== undefined },
    appQueryClient,
  );

  const steward = community !== undefined && isCommunityStewardOf(community, viewerId);
  const joinRequests = useInfiniteQuery(
    { ...communityJoinRequestsQueryOptions(apiDeps, community?.id ?? communityId), enabled: enabled && steward },
    appQueryClient,
  );
  const requests = steward ? (joinRequests.data?.pages.flatMap((page) => page.requests) ?? []) : [];

  const scroller = useRef<HTMLElement | null>(null);
  const rows = members.data?.pages.flatMap((page) => page.members) ?? null;
  const sentinel = useLoadMoreSentinel({
    root: scroller,
    rootMargin: '0px 0px 240px 0px',
    enabled: members.hasNextPage && !members.isFetchingNextPage && !members.isFetchNextPageError,
    onReach: () => void members.fetchNextPage(),
  });

  const refetchMembers = members.refetch;
  const refetchRequests = joinRequests.refetch;
  const onRefresh = useCallback(() => Promise.all([refetchMembers(), steward ? refetchRequests() : null]).then(() => undefined), [refetchMembers, refetchRequests, steward]);
  const pull = usePullToRefresh({ root: scroller, onRefresh, threshold: PULL_THRESHOLD });

  const sections = useMemo(() => (rows === null ? [] : memberSectionsOf(rows, community?.createdBy ?? null)), [rows, community?.createdBy]);
  const order = useMemo(() => [...requests, ...sections.flatMap((section) => section.members)], [requests, sections]);
  useListReorderFlip(scroller, order);

  /* UNE LIGNE RETIRÉE SE REPLIE, UNE LIGNE QUI CHANGE DE SECTION NE LAISSE AUCUN FANTÔME (#18318, M1) :
     une ligne ne sort que si son membre n'est plus nulle part ; une section vidée ne sort que si aucun
     de ses derniers membres ne vit ailleurs (sinon le fantôme de la section le montrerait deux fois). */
  const liveIds = useMemo(() => new Set(sections.flatMap((section) => section.members.map((member) => member.id))), [sections]);
  const lastSectionIds = useRef(new Map<string, readonly string[]>());
  useLayoutEffect(() => {
    sections.forEach((section) => lastSectionIds.current.set(section.role, section.members.map((member) => member.id)));
  }, [sections]);
  const rowMayExit = (id: string) => !liveIds.has(id);
  const sectionMayExit = (role: string) => (lastSectionIds.current.get(role) ?? []).every(rowMayExit);

  const actionDeps = { ...apiDeps, queryClient: appQueryClient, isOnline: () => navigator.onLine };

  const settle = (target: CommunityMember, outcome: MemberGestureOutcome): GestureFailure | null => {
    setPending(null);
    const failed = failureOf(outcome);
    setFailure(failed === null ? null : { targetId: target.id, failure: failed });
    return failed;
  };

  const changeRole = async (member: CommunityMember, role: CommunityMemberRole) => {
    if (community === undefined || pending !== null) return;
    setExpanded(null);
    setPending(member.id);
    setFailure(null);
    if (settle(member, await performChangeMemberRole({ community, member, role, deps: actionDeps })) !== null) return;
    requestAnimationFrame(() =>
      document.querySelector(`[data-community-member="${CSS.escape(member.userId)}"]`)?.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'instant' : 'smooth' }),
    );
  };

  const remove = async (member: CommunityMember) => {
    if (community === undefined || pending !== null) return;
    setRemoving(null);
    setExpanded(null);
    setPending(member.id);
    setFailure(null);
    settle(member, await performRemoveMember({ community, member, deps: actionDeps }));
  };

  const decide = async (request: CommunityJoinRequest, decision: JoinRequestDecision) => {
    if (community === undefined || deciding.has(request.id)) return;
    setRejecting(null);
    setDeciding((current) => new Set([...current, request.id]));
    setFailure(null);
    const outcome = await performDecideJoinRequest({ community, request, decision, deps: actionDeps });
    setDeciding((current) => new Set([...current].filter((id) => id !== request.id)));
    const failed = requestFailureOf(outcome);
    setFailure(failed === null ? null : { targetId: request.id, failure: failed });
    if (outcome.status === 'accepted') announcer.announce(translateMembership(language, 'community.members.requests.accepted', { name: request.name }));
    if (outcome.status === 'gone') announcer.announce(translateMembership(language, 'community.members.requests.gone'));
  };

  const rowFailureOf = (targetId: string) =>
    failure === null || failure.targetId !== targetId ? null : { text: translateMembership(language, FAILURE_KEY[failure.failure]), urgent: failure.failure !== 'offline' };

  const failedRow = failure === null ? null : rowFailureOf(failure.targetId);

  const openInvite = community !== undefined && canInviteOf(community) ? () => setInviting(true) : undefined;

  const refused =
    (detail.error instanceof ApiError && (detail.error.status === 403 || detail.error.status === 404)) ||
    (members.error instanceof ApiError && (members.error.status === 403 || members.error.status === 404));

  const body =
    rows === null ? (
      members.isError || (community === undefined && detail.isError) ? (
        <MembersLoadError language={language} onRetry={() => void (community === undefined ? detail.refetch() : members.refetch())} />
      ) : (
        <MembersSkeleton language={language} />
      )
    ) : rows.length === 0 ? (
      <MembersEmpty language={language} />
    ) : (
      <div className="grid gap-5">
        {requests.length === 0 ? null : (
          <JoinRequestsSection
            language={language}
            requests={requests}
            hasMore={joinRequests.hasNextPage}
            busy={!online}
            pendingIds={deciding}
            onAccept={(request) => void decide(request, 'accept')}
            onReject={(request) => setRejecting(request)}
            onMore={() => void joinRequests.fetchNextPage()}
            failure={failure === null || failedRow === null ? null : { requestId: failure.targetId, ...failedRow }}
          />
        )}
        <ExitPresence scope={communityId} mayExit={sectionMayExit}>
          {sections.map((section) => (
            <MemberSection key={section.role} language={language} role={section.role} count={section.members.length}>
              <ExitPresence scope={communityId} mayExit={rowMayExit}>
                {section.members.map((member, index) => (
                  <MemberRow
                    key={member.id}
                    language={language}
                    member={member}
                    first={index === 0}
                    isViewer={member.userId === viewerId}
                    gestures={memberGesturesOf({ member, viewerRole: community?.viewerRole, viewerId, createdBy: community?.createdBy ?? null })}
                    expanded={expanded === member.id}
                    pending={pending === member.id || !online}
                    onToggle={() => setExpanded((open) => (open === member.id ? null : member.id))}
                    onRole={(role) => void changeRole(member, role)}
                    onRemove={() => setRemoving(member)}
                    failure={rowFailureOf(member.id)}
                  />
                ))}
              </ExitPresence>
            </MemberSection>
          ))}
        </ExitPresence>
        {members.hasNextPage ? <div ref={sentinel.observe} aria-hidden="true" style={{ height: 1 }} /> : null}
      </div>
    );

  return (
    <div className="relative flex h-dvh flex-col overflow-hidden">
      <header className="flex shrink-0 items-center gap-2 px-2 pt-safe">
        <div className="flex items-center gap-2" style={{ height: COMMUNITIES_HEADER_HEIGHT }}>
          <Link
            to="community"
            params={{ community: communityId }}
            replace
            onClick={returnToOrigin}
            aria-label={translate(language, 'community.detail.back')}
            data-community-members-back
            className={`${PRESS_FEEDBACK} ${CHROME_ACTION_HIT_CLASS} focus-visible:outline-2 focus-visible:outline-offset-2`}
            style={{ color: 'var(--color-ios-brand)' }}
          >
            <ChromeActionDisc>
              <Glyph name="caretLeft" size={16} className="rtl:-scale-x-100" />
            </ChromeActionDisc>
          </Link>
          <h1 className="grid min-w-0 text-title font-bold" style={{ color: 'var(--color-ios-ink)' }}>
            <span>{translateMembership(language, 'community.members.title')}</span>
            {community === undefined ? null : (
              <span className="truncate text-caption font-medium" style={{ color: 'var(--color-ios-ink-2)' }}>
                {community.name}
              </span>
            )}
          </h1>
        </div>
        {openInvite === undefined ? null : <MembersInviteAction language={language} onInvite={openInvite} />}
      </header>
      <PullIndicator phase={pull.phase} offsetPx={pull.offsetPx} reducedMotion={pull.reducedMotion} />
      <main id="contenu" ref={scroller} className="flex-1 overflow-y-auto overscroll-contain pb-safe" style={pullTransform(pull.phase, pull.offsetPx)}>
        <div className="mx-auto grid max-w-xl gap-4 px-4 pb-24 pt-2">
          {online ? null : <CommunitiesOfflineNotice language={language} scope="community" />}
          {refused ? <CommunityRefused language={language} /> : body}
        </div>
      </main>
      <LiveAnnouncement text={announcer.text} tone={announcer.tone} marker="communityMembers" />
      {inviting && community !== undefined ? (
        <Suspense fallback={null}>
          <CommunityInviteSheet community={community} deps={actionDeps} language={language} onClose={() => setInviting(false)} onDone={(status) => announcer.announce(status)} />
        </Suspense>
      ) : null}
      {removing === null ? null : (
        <ConfirmDialog
          name="community-member-remove"
          title={translateMembership(language, 'community.members.remove.confirm.title', { name: removing.name })}
          body={translateMembership(language, 'community.members.remove.confirm.body', { name: removing.name })}
          cancelLabel={translate(language, 'common.cancel')}
          confirmLabel={translateMembership(language, 'community.members.remove.confirm.action')}
          tone="destructive"
          onCancel={() => setRemoving(null)}
          onConfirm={() => void remove(removing)}
        />
      )}
      {rejecting === null ? null : (
        <ConfirmDialog
          name="community-join-request-reject"
          title={translateMembership(language, 'community.members.requests.rejectLabel', { name: rejecting.name })}
          body={translateMembership(language, 'community.members.requests.reject.confirm.body', { name: rejecting.name })}
          cancelLabel={translate(language, 'common.cancel')}
          confirmLabel={translateMembership(language, 'community.members.requests.reject')}
          tone="destructive"
          onCancel={() => setRejecting(null)}
          onConfirm={() => void decide(rejecting, 'reject')}
        />
      )}
    </div>
  );
}
