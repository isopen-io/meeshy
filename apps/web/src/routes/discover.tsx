import '@/styles/discover-rows.css';
import '@/styles/kit-motion.css';
import { rememberSearchId, useSearchTelemetry } from '@/lib/telemetry/search-telemetry';
import { keepPreviousData, useInfiniteQuery, useQuery, type UseInfiniteQueryResult } from '@tanstack/react-query';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore } from 'zustand/react';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { LensPaginationFooter } from '@/components/lens-pagination-footer';
import { LiveAnnouncement } from '@/components/live-announcement';
import { PullIndicator } from '@/components/pull-indicator';
import { RevalidatingPill } from '@/components/revalidating-pill';
import { blockedUsersQueryOptions, flattenBlockedUsers } from '@/lib/api/blocks';
import { unwrap } from '@/lib/api/client';
import { apiDeps } from '@/lib/api/deps';
import { createDirectConversation } from '@/lib/api/conversations';
import {
  performDismissSuggestion,
  performRenameContact,
  performRespondToRequest,
  performSendRequest,
  performUnblock,
  type FriendActionDeps,
  type FriendActionOutcome,
} from '@/lib/api/friend-actions';
import {
  FRIEND_REQUESTS_PAGE_SIZE,
  flattenFriendRequests,
  friendRequestsQueryOptions,
  type FriendRequestRecord,
  type PersonSummary,
} from '@/lib/api/friend-requests';
import { FRIEND_SUGGESTIONS_QUERY_KEY, personOfSuggestion, primaryReasonOf } from '@/lib/api/friend-suggestions';
import { FRIENDS_QUERY_PREFIX } from '@/lib/api/friends-keys';
import { performEmailInvitation } from '@/lib/api/invitations';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { searchUsers } from '@/lib/api/users-search';
import { resolveViewer } from '@/lib/api/viewer';
import { suggestionReasonLabel } from '@/lib/discover/suggestion-reason';
import { useSeenFriendSuggestions } from '@/lib/discover/use-friend-suggestions';
import {
  DISCOVER_TAB_PARAM,
  REQUEST_FILTER_PARAM,
  friendsDestinationFromSearch,
  personNameOf,
  relationshipIndexOf,
  relationshipOf,
  type FriendsView,
} from '@/lib/discover/view';
import { translate, type InterfaceCatalogKey } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { loadMoreRootMargin, paginationStateOf, showsAllLoadedHint } from '@/lib/lens/pagination';
import { useOnline } from '@/lib/net/online';
import { useSearch } from '@/lib/router';
import { href, navigate } from '@/routes/route-table';
import { coldStateOf } from '@/lib/view/cold-state';
import { PULL_THRESHOLD, pullTransform } from '@/lib/view/pull-to-refresh';
import { useTapGate } from '@/lib/view/tap-gate';
import { ExitPresence } from '@/lib/view/exit-presence';
import { useFocusSuccessor } from '@/lib/view/focus-successor';
import { useListReorderFlip } from '@/lib/view/list-reorder-flip';
import { useExhaustPages } from '@/lib/view/use-exhaust-pages';
import { announcementToneOf } from '@/lib/view/announcement-tone';
import { useLiveAnnouncer } from '@/lib/view/use-live-announcer';
import { useLoadMoreSentinel } from '@/lib/view/use-load-more-sentinel';
import { useMinute } from '@/lib/view/use-minute';
import { usePullToRefresh } from '@/lib/view/use-pull-to-refresh';
import { impact, success, warning } from '@/lib/view/haptics';
import { peekProfile } from '@/lib/view/profile-peek';
import { useScrollportMemory } from '@/lib/view/use-scrollport-memory';
import { useSettled } from '@/lib/view/use-settled';
import {
  BlockedList,
  ExitBlock,
  BlockedPersonRow,
  DISCOVER_TOP_RESERVE,
  DiscoverEmpty,
  DiscoverError,
  DiscoverGlyph,
  DiscoverHeader,
  DiscoverOfflineNotice,
  DiscoverSearchField,
  DiscoverSkeleton,
  FriendsSection,
  InviteCard,
  PERSON_ROW_HEIGHT,
  PersonResultRow,
  SuggestionPersonRow,
  type ConnectionHandlers,
  type InviteStatus,
} from '@/routes/discover-parts';
import { translateMyFriends } from '@/lib/i18n-my-friends-catalog';
import { useMyFriendsCatalog } from '@/lib/use-my-friends-catalog';
import { PhoneAddPrompt } from '@/components/phone-add-prompt';
import { usePhoneAddPrompt } from '@/lib/view/use-phone-add-prompt';
import type { RelationRequestLevel } from '@meeshy/shared/types/relation';
import { RELATION_LINKS_QUERY_KEY } from '@/lib/api/friends-keys';
import { relationLinksQueryOptions } from '@/lib/api/relations';
import { MeeshyChipRow } from '@/components/kit/meeshy-chip-row';
import { myFriendsOf } from '@/lib/discover/my-friends';
import { SECTION_RAIL_ALL, sectionRailOf, showsAllOnlyContent, type SectionRailItem } from '@/lib/discover/section-rail';
import { DiscoverFriendsSection } from '@/routes/discover-friends';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { FriendRequestRow, type RequestRowHandlers } from '@/routes/friend-request-row';
import type { raiseCaption as RaiseCaption } from '@/routes/discover-raise-caption';

/* L'onglet « Cercles » et le rituel du Sang (#13938) se chargent À LA DEMANDE :
   Découvrir ne les paie que si on les ouvre (`budgets.json` › `discover`). */
const CirclesPanel = lazy(() => import('@/routes/discover-circles').then((m) => ({ default: m.CirclesPanel })));
const BloodRitualDialog = lazy(() => import('@/routes/blood-ritual-dialog').then((m) => ({ default: m.BloodRitualDialog })));

/** Le cran d'une demande de montée (« Demande le niveau Proche ») : son module et le catalogue des cercles ne se chargent que si une demande en porte un. */
function useRaiseCaption(rows: readonly FriendRequestRecord[], language: InterfaceLanguage): typeof RaiseCaption | null {
  const needed = rows.some((row) => row.targetLevel !== undefined);
  const [caption, setCaption] = useState<{ readonly language: InterfaceLanguage; readonly of: typeof RaiseCaption } | null>(null);
  const ready = caption !== null && caption.language === language;
  useEffect(() => {
    if (!needed || ready) return undefined;
    let live = true;
    void Promise.all([import('@/routes/discover-raise-caption'), loadCirclesCatalog(language)]).then(
      ([m]) => {
        if (live) setCaption({ language, of: m.raiseCaption });
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [needed, ready, language]);
  return ready ? caption.of : null;
}

/**
 * **LA VUE AMIS** (#6363, #21317) — à l'adresse `/discover`, ouverte par la
 * porte « Amis » des en-têtes : UNE liste, sans onglets. La recherche en tête
 * (deux caractères), puis les sections dans l'ordre de ce qu'il y a à faire,
 * chacune absente quand elle est vide :
 *
 * 1. « À répondre » — les demandes reçues, Accepter ou Refuser ;
 * 2. « Amis » (#22495) — les amis rangés par lettre, l'index A…Z à droite, la
 *    ligne d'un ami (A1–A9), son aperçu à l'appui long ou au clic droit ; sous
 *    eux, « En attente » — les demandes envoyées, Annuler ;
 * 3. « Suggestions » — les personnes proposées aujourd'hui (#21316), Ajouter,
 *    Écrire, écarter.
 *
 * **Le rail de sections** (#22495, G1, `section-rail.ts`, iso `MeeshySectionRail`) :
 * « Tout », puis une puce par section pleine, dès trois sections ; la vue s'ouvre
 * sur « Amis ». « Cercles » est un bouton de l'en-tête ; les tuiles « Mon réseau »
 * sont parties, et le web n'a pas de carnet. « Bloqués » reste une liste à part,
 * ouverte par le menu ⋯ de l'en-tête ; les anciennes adresses d'onglet atterrissent
 * au bon endroit (`friendsDestinationFromSearch`).
 *
 * **Une source par fait.** Les demandes reçues, la pastille de la porte
 * « Amis » (#6321) et le compte du profil lisent le MÊME panier
 * (`friend-requests.ts`) ; l'état de chaque personne de la recherche et des
 * suggestions (Ajouter, En attente, Accepter/Refuser, Contact, Bloqué) se lit
 * dans ces mêmes paniers (`relationshipIndexOf`). Un geste les fait bouger
 * ensemble, au tap (`friend-actions.ts`) ; `friend-request:*` les invalide
 * (`socket.ts`).
 *
 * **Cache d'abord.** Les paniers et les suggestions sont persistés
 * (`query-client.ts`) et se peignent au premier rendu ; le squelette ne vient
 * que sur un cache vide. Une recherche garde les résultats précédents le temps
 * que la suivante réponde.
 *
 * **Ce que l'écran n'offre pas**, parce que le web n'a pas de quoi le faire (loi
 * 4) : inviter par SMS et retrouver son carnet d'adresses (#6394), la
 * découverte à proximité (#6397). D-62. « Du nouveau » (contacts arrivés,
 * demandes acceptées) n'y est pas encore : ces faits vivent dans la cloche,
 * dont les catégories ne les isolent pas.
 */

const SEARCH_DEBOUNCE_MS = 350;
const MIN_QUERY_LENGTH = 2;
const ANNOUNCE_MS = 4000;

type ListQuery = Pick<UseInfiniteQueryResult, 'data' | 'isError' | 'isPaused' | 'isFetching' | 'refetch' | 'fetchNextPage'>;

type AnnounceKey = Extract<InterfaceCatalogKey, `discover.announce.${string}`>;

/** Les sections de la vue Amis qui ont une puce (#22495, G1) — dans l'ordre de la liste. */
type FriendsChip = 'received' | 'friends' | 'suggestions';

export default function DiscoverScreen() {
  const language = currentInterfaceLanguage();
  const [search] = useSearch();
  const { view, focus } = friendsDestinationFromSearch(search.get(DISCOVER_TAB_PARAM), search.get(REQUEST_FILTER_PARAM));
  const frame = useRef<HTMLDivElement | null>(null);
  useScrollportMemory(frame);
  const online = useOnline();
  const minute = useMinute();
  const now = useMemo(() => new Date(), [minute]);
  const session = useStore(sessionStore, (state) => state.session);
  const enabled = apiDeps.source === 'fixtures' || session.status === 'authenticated';
  const viewerId = resolveViewer({ source: apiDeps.source, session }).id ?? null;
  /* « AJOUTEZ VOTRE NUMÉRO » (#8843) — là où l'on cherche des gens, si le
     profil n'en a pas ; miroir de la vue iOS d'avant la recherche par contacts. */
  const phonePrompt = usePhoneAddPrompt(enabled);
  const friendsCatalogReady = useMyFriendsCatalog(language);

  const received = useInfiniteQuery({ ...friendRequestsQueryOptions(apiDeps, 'received'), enabled }, appQueryClient);
  const sent = useInfiniteQuery({ ...friendRequestsQueryOptions(apiDeps, 'sent'), enabled }, appQueryClient);
  const accepted = useInfiniteQuery({ ...friendRequestsQueryOptions(apiDeps, 'accepted'), enabled }, appQueryClient);
  const blocked = useInfiniteQuery({ ...blockedUsersQueryOptions(apiDeps), enabled }, appQueryClient);
  /* L'INDEX de relation (#6421) doit lire TOUS les contacts et TOUS les
     bloqués, pas seulement leur première page — `accepted` n'a aucune liste
     visible pour le faire défiler, et `blocked` ne défile que sous son
     propre onglet. */
  useExhaustPages(accepted, enabled);
  useExhaustPages(blocked, enabled);

  const receivedRows = useMemo(() => flattenFriendRequests(received.data), [received.data]);
  const sentRows = useMemo(() => flattenFriendRequests(sent.data), [sent.data]);
  const acceptedRows = useMemo(() => flattenFriendRequests(accepted.data), [accepted.data]);
  /* LE NIVEAU DE CHAQUE AMI (#22495, A6) — celui que la passerelle sert pour le lien (`GET /relations`, persisté,
     la même entrée que « Cercles » et la pastille de cercle des avatars). */
  const links = useQuery({ ...relationLinksQueryOptions(apiDeps), enabled: enabled && view === 'friends' }, appQueryClient);
  const friends = useMemo(() => myFriendsOf({ viewerId, accepted: acceptedRows, links: links.data ?? [] }), [viewerId, acceptedRows, links.data]);
  const blockedRows = useMemo(() => flattenBlockedUsers(blocked.data), [blocked.data]);
  const index = useMemo(
    () => relationshipIndexOf({ viewerId, received: receivedRows, sent: sentRows, accepted: acceptedRows, blocked: blockedRows }),
    [viewerId, receivedRows, sentRows, acceptedRows, blockedRows],
  );

  const announcer = useLiveAnnouncer(ANNOUNCE_MS);
  const { announce } = announcer;
  const deps: FriendActionDeps = useMemo(
    () => ({ ...apiDeps, queryClient: appQueryClient, isOnline: () => navigator.onLine, viewerId: () => viewerId }),
    [viewerId],
  );
  /* L'ENCRE DIT LA NATURE (revue #7083) : un refus et un hors-ligne ne se
     lisent pas comme une réussite. Le ton voyage avec le texte, dans le même
     état — voir `use-live-announcer.ts`. */
  const report = useCallback(
    (outcome: FriendActionOutcome, done: AnnounceKey, failed: AnnounceKey) => {
      if (outcome !== 'done') warning();
      announce(
        translate(language, outcome === 'done' ? done : outcome === 'offline' ? 'discover.announce.offline' : failed),
        announcementToneOf(outcome),
      );
    },
    [announce, language],
  );

  /* Un geste REMPLACE ce qu'il touche : le second tap d'un double tap
     n'atteint ni la ligne qui remonte, ni le bouton qui a pris la place (#6417). */
  const admitTap = useTapGate();
  /* LE RITUEL DU SANG (#13938) — une demande de Sang ne s'accepte pas par
     `PATCH accept` (`RELATION_RITUAL_REQUIRED`) : « Accepter » l'ouvre, depuis
     « Cercles » comme depuis « Demandes ». */
  const [ritualTarget, setRitualTarget] = useState<{ readonly userId: string; readonly name: string } | null>(null);
  const openRitual = useCallback(
    (userId: string, person: PersonSummary | null) => setRitualTarget({ userId, name: personNameOf(person, translate(language, 'discover.unknown')) }),
    [language],
  );
  const closeRitual = useCallback(() => {
    setRitualTarget(null);
    void appQueryClient.invalidateQueries({ queryKey: FRIENDS_QUERY_PREFIX });
  }, []);
  const onAccept = useCallback(
    (request: FriendRequestRecord) => {
      if (request.targetLevel === 'BLOOD') {
        openRitual(request.senderId, request.sender);
        return;
      }
      if (!admitTap()) return;
      impact('medium');
      void performRespondToRequest({ request, action: 'accept', deps }).then((o) => report(o, 'discover.announce.accepted', 'discover.announce.acceptFailed'));
    },
    [admitTap, deps, report, openRitual],
  );
  const onReject = useCallback(
    (request: FriendRequestRecord) => {
      if (!admitTap()) return;
      impact('medium');
      void performRespondToRequest({ request, action: 'reject', deps }).then((o) => report(o, 'discover.announce.rejected', 'discover.announce.rejectFailed'));
    },
    [admitTap, deps, report],
  );
  const onCancel = useCallback(
    (request: FriendRequestRecord) => {
      if (!admitTap()) return;
      impact('medium');
      void performRespondToRequest({ request, action: 'cancel', deps }).then((o) => report(o, 'discover.announce.cancelled', 'discover.announce.cancelFailed'));
    },
    [admitTap, deps, report],
  );
  const onAdd = useCallback(
    (person: PersonSummary) => {
      if (!admitTap()) return;
      success();
      void performSendRequest({ person, deps }).then((o) => report(o, 'discover.announce.sent', 'discover.announce.sendFailed'));
    },
    [admitTap, deps, report],
  );
  const handlers: ConnectionHandlers = useMemo(() => ({ onAdd, onCancel, onAccept, onReject }), [onAdd, onCancel, onAccept, onReject]);
  /* DEMANDER UN CRAN (#13938) — le même geste optimiste qu'« Ajouter », avec le cran visé. */
  const onRaise = useCallback(
    (person: PersonSummary, targetLevel: RelationRequestLevel) => {
      if (!admitTap()) return;
      success();
      void performSendRequest({ person, targetLevel, deps }).then((o) => report(o, 'discover.announce.sent', 'discover.announce.sendFailed'));
    },
    [admitTap, deps, report],
  );
  const onRename = useCallback((userId: string, name: string | null) => performRenameContact({ userId, name, deps }), [deps]);
  const circleHandlers: RequestRowHandlers = useMemo(
    () => ({ onAccept, onReject, onCancel, onRitual: openRitual }),
    [onAccept, onReject, onCancel, openRitual],
  );
  /* Le cran d'une demande de montée dans « Demandes » (iso `RequestsTab.levelCaption`) — dès que son module et le catalogue des cercles sont là. */
  const caption = useRaiseCaption(
    useMemo(() => [...receivedRows, ...sentRows], [receivedRows, sentRows]),
    language,
  );
  const levelCaption = (request: FriendRequestRecord, direction: 'incoming' | 'outgoing'): string | null => (caption === null ? null : caption(language, request, direction));
  /* Le rituel s'offre sur la ligne dès que le catalogue des cercles est là ; avant, « Accepter » l'ouvre (`onAccept`). */
  const requestRowHandlers: RequestRowHandlers = useMemo(
    () => (caption === null ? { onAccept, onReject, onCancel } : circleHandlers),
    [caption, onAccept, onReject, onCancel, circleHandlers],
  );

  /* Débloquer passe par une confirmation modale : un double tap n'y retire
     personne, il ne peut qu'ouvrir une confirmation — la porte n'y est pas. */
  const [unblockTarget, setUnblockTarget] = useState<PersonSummary | null>(null);
  const closeConfirm = useCallback(() => setUnblockTarget(null), []);
  const confirmUnblock = useCallback(() => {
    if (unblockTarget === null) return;
    setUnblockTarget(null);
    impact('medium');
    void performUnblock({ person: unblockTarget, deps }).then((o) => report(o, 'discover.announce.unblocked', 'discover.announce.unblockFailed'));
  }, [unblockTarget, deps, report]);

  const [typed, setTyped] = useState('');
  const query = useSettled(typed, SEARCH_DEBOUNCE_MS).trim();
  const searchIds = useRef(new Map<string, string>());
  const results = useQuery(
    {
      queryKey: ['users', 'search', query],
      queryFn: async () => {
        const served = await searchUsers(apiDeps, query);
        rememberSearchId(searchIds.current, query, served);
        return unwrap(served);
      },
      enabled: enabled && view === 'friends' && query.length >= MIN_QUERY_LENGTH,
      placeholderData: keepPreviousData,
    },
    appQueryClient,
  );
  const { onResultsClick } = useSearchTelemetry({
    query,
    results: results.data,
    searchId: searchIds.current.get(query),
    settled: !results.isPlaceholderData,
    minLength: MIN_QUERY_LENGTH,
    resultKind: 'profile',
    targetKind: 'profile',
    rowAttribute: 'data-person',
  });

  const [email, setEmail] = useState('');
  const [invite, setInvite] = useState<{ readonly status: InviteStatus; readonly sentTo: string }>({ status: 'idle', sentTo: '' });
  const submitInvite = useCallback(() => {
    if (invite.status === 'sending') return;
    const address = email.trim();
    setInvite({ status: 'sending', sentTo: '' });
    void performEmailInvitation({ email: address, deps }).then((status) => {
      setInvite({ status, sentTo: address });
      if (status !== 'sent') {
        warning();
        return;
      }
      success();
      setEmail('');
    });
  }, [invite.status, email, deps]);

  const suggestions = useSeenFriendSuggestions(enabled && view === 'friends', viewerId);
  const suggestionRows = useMemo(
    () =>
      suggestions.flatMap((suggestion) => {
        const relationship = relationshipOf(index, suggestion.id);
        if (relationship.kind !== 'none' && relationship.kind !== 'pendingSent') return [];
        const reason = primaryReasonOf(suggestion.reasons);
        return [{ person: personOfSuggestion(suggestion), look: suggestion, relationship, reason: reason === null ? null : suggestionReasonLabel(language, reason) }];
      }),
    [suggestions, index, language],
  );
  /* UNE PERSONNE, UNE LIGNE : celle qu'on vient d'ajouter depuis « Suggestions »
     y reste, « En attente » — elle ne saute pas dans la section du bas sous le
     doigt, et le focus du clavier garde son bouton. */
  const pendingRows = useMemo(() => {
    const suggested = new Set(suggestionRows.map((row) => row.person.id));
    return sentRows.filter((request) => !suggested.has(request.receiverId));
  }, [sentRows, suggestionRows]);
  const onDismiss = useCallback(
    (person: PersonSummary) => {
      if (!admitTap()) return;
      impact('light');
      void performDismissSuggestion({ userId: person.id, deps }).then((o) => report(o, 'discover.announce.dismissed', 'discover.announce.dismissFailed'));
    },
    [admitTap, deps, report],
  );
  const [writingId, setWritingId] = useState<string | null>(null);
  const onMessage = useCallback(
    (person: PersonSummary) => {
      if (!admitTap()) return;
      if (!navigator.onLine) {
        report('offline', 'discover.announce.sent', 'discover.announce.messageFailed');
        return;
      }
      setWritingId(person.id);
      void createDirectConversation(apiDeps, person.id).then((result) => {
        setWritingId(null);
        if (result.ok) navigate(href('thread', { conversation: result.data.id }));
        else report('failed', 'discover.announce.sent', 'discover.announce.messageFailed');
      });
    },
    [admitTap, report],
  );
  /* LA PUCE GARDÉE (#22495, G1) : « Amis » à l'ouverture ; une ancienne adresse de section y mène (« En attente »
     vit sous « Amis »). */
  const [requestedChip, setRequestedChip] = useState<SectionRailItem<FriendsChip>>(focus === 'received' ? 'received' : 'friends');
  const onOpenProfile = useCallback((username: string) => {
    if (!peekProfile(username)) navigate(href('userProfile', { username }));
  }, []);

  const refreshTargets: readonly ListQuery[] = view === 'blocked' ? [blocked] : view === 'circles' ? [received, sent, accepted] : [received, sent, accepted, blocked];
  const onRefresh = useCallback(
    () =>
      Promise.all([
        ...refreshTargets.map((target) => target.refetch()),
        ...(view === 'circles' ? [appQueryClient.refetchQueries({ queryKey: RELATION_LINKS_QUERY_KEY })] : []),
        ...(view === 'friends' ? [appQueryClient.refetchQueries({ queryKey: FRIEND_SUGGESTIONS_QUERY_KEY })] : []),
      ]).then(() => undefined),
    [refreshTargets, view],
  );
  const pull = usePullToRefresh({ root: frame, onRefresh, threshold: PULL_THRESHOLD });

  const receivedTail = useListTail(frame, received, view === 'friends');
  const sentTail = useListTail(frame, sent, view === 'friends');
  const blockedTail = useListTail(frame, blocked, view === 'blocked');
  const listFooter = (tail: ListTail, count: number) => (
    <LensPaginationFooter
      state={tail.state}
      showsAllLoadedHint={showsAllLoadedHint(count, FRIEND_REQUESTS_PAGE_SIZE)}
      exhaustedLabel={translate(language, 'discover.allLoaded')}
      onRetry={tail.retry}
      sentinelRef={tail.observe}
    />
  );

  const listBody = (list: ListQuery, count: number, rows: ReactNode) =>
    list.data === undefined ? (
      coldStateOf(list) === 'error' ? (
        <DiscoverError language={language} online={online} retrying={list.isFetching} onRetry={() => void list.refetch()} />
      ) : coldStateOf(list) === 'offline' ? (
        <DiscoverOfflineNotice language={language} cold />
      ) : (
        <DiscoverSkeleton />
      )
    ) : (
      <>
        {online || count === 0 ? null : <DiscoverOfflineNotice language={language} cold={false} />}
        {rows}
      </>
    );

  const searching = query.length >= MIN_QUERY_LENGTH;
  const searchBody = !searching ? null : results.data === undefined && results.isError ? (
    <p role="alert" data-discover-search-state="error" className="py-6 text-center text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
      {translate(language, 'discover.search.error')}
    </p>
  ) : results.data === undefined ? (
    <div role="status" data-discover-search-state="searching">
      <span className="sr-only">{translate(language, 'discover.search.searching')}</span>
      <DiscoverSkeleton />
    </div>
  ) : results.data.length === 0 && !results.isPlaceholderData ? (
    <p role="status" data-discover-search-state="empty" className="py-6 text-center text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
      {translate(language, 'discover.search.empty', { query })}
    </p>
  ) : (
    <div className="relative">
      <RevalidatingPill shown={results.isPlaceholderData && results.isFetching} label={translate(language, 'discover.search.searching')} />
      <ul data-discover-results data-discover-rise aria-busy={results.isPlaceholderData} className="flex flex-col" onClickCapture={onResultsClick}>
        {results.data.map((person) => (
          <PersonResultRow key={person.id} language={language} person={person} relationship={relationshipOf(index, person.id)} handlers={handlers} onOpenProfile={onOpenProfile} />
        ))}
      </ul>
    </div>
  );

  /* UNE ANCIENNE ADRESSE VISAIT UNE SECTION (`?onglet=requests`,
     `&demandes=sent`) : la liste s'y place dès que la section existe, et s'y
     REPLACE quand une section du dessus arrive après elle (les paniers ne
     répondent pas ensemble) — jusqu'au premier geste du lecteur, qui reprend
     la main sur le défilement. */
  const focusReleased = useRef(false);
  const focusReady = focus === 'received' ? receivedRows.length > 0 : focus === 'sent' ? pendingRows.length > 0 : false;
  useEffect(() => {
    const node = frame.current;
    if (node === null || focus === null) return undefined;
    const release = () => {
      focusReleased.current = true;
    };
    const gestures = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
    gestures.forEach((gesture) => node.addEventListener(gesture, release, { passive: true }));
    return () => gestures.forEach((gesture) => node.removeEventListener(gesture, release));
  }, [focus]);
  useEffect(() => {
    if (focus === null || !focusReady || focusReleased.current) return;
    frame.current?.querySelector(`[data-friends-section="${focus}"]`)?.scrollIntoView({ block: 'start' });
  }, [focus, focusReady, receivedRows.length, suggestionRows.length, pendingRows.length, searching]);

  /* Le titre d'une section qui se replie est inerte (#25411) : le focus va au premier titre qui reste. */
  const nextLanding = () =>
    [...(frame.current?.querySelectorAll<HTMLElement>('[data-friends-section-heading]') ?? [])].find((heading) => heading.closest('[inert]') === null)
    ?? frame.current?.querySelector<HTMLElement>('[data-discover-search]')
    ?? null;
  const receivedFocus = useFocusSuccessor(nextLanding);
  const suggestionFocus = useFocusSuccessor(nextLanding);
  const sentFocus = useFocusSuccessor(nextLanding);
  const blockedFocus = useFocusSuccessor(nextLanding);

  const sectionCount = receivedRows.length + suggestionRows.length + pendingRows.length + friends.length;
  const rowOrder = useMemo(
    () =>
      view === 'blocked'
        ? blockedRows.map((person) => ({ id: person.id }))
        : [...receivedRows.map((request) => ({ id: request.id })), ...suggestionRows.map((row) => ({ id: row.person.id })), ...pendingRows.map((request) => ({ id: request.id }))],
    [view, blockedRows, receivedRows, suggestionRows, pendingRows],
  );
  useListReorderFlip(frame, rowOrder);
  const filledSections: readonly FriendsChip[] = [
    ...(receivedRows.length > 0 ? (['received'] as const) : []),
    ...(friends.length > 0 || pendingRows.length > 0 ? (['friends'] as const) : []),
    ...(suggestionRows.length > 0 ? (['suggestions'] as const) : []),
  ];
  const rail = sectionRailOf<FriendsChip>({
    filled: filledSections,
    requested: requestedChip,
    searching,
  });
  const shows = (section: FriendsChip): boolean => rail.visible.includes(section);
  const chipTitle = (chip: SectionRailItem<FriendsChip>): string => {
    switch (chip) {
      case SECTION_RAIL_ALL:
        return translateMyFriends(language, 'myFriends.rail.all');
      case 'received':
        return `${translate(language, 'friends.section.toAnswer')} · ${receivedRows.length}`;
      case 'friends':
        return friends.length === 0 ? translate(language, 'friends.title') : `${translate(language, 'friends.title')} · ${friends.length}`;
      case 'suggestions':
        return translate(language, 'friends.section.suggestions');
    }
  };
  const chips =
    rail.items.length === 0 || !friendsCatalogReady ? null : (
      <div className="px-4 pb-1">
        <MeeshyChipRow
          chips={rail.items.map((chip) => ({ id: chip, title: chipTitle(chip), probe: { 'data-friends-chip': chip } }))}
          selection={[rail.selection]}
          label={translateMyFriends(language, 'myFriends.rail.label')}
          surface="theme"
          data={{ 'data-friends-rail': rail.selection }}
          onChange={(next, tapped) => setRequestedChip((next[0] ?? tapped) as SectionRailItem<FriendsChip>)}
        />
      </div>
    );
  const sectionEmptied = (key: string): boolean => !filledSections.some((section) => section === key);
  const friendsEmpty = <DiscoverEmpty data="friends" glyph={<DiscoverGlyph name="userCheck" size={44} />} title={translate(language, 'friends.empty.title')} />;
  const sections = (
    <ExitPresence scope="friends-sections" mayExit={sectionEmptied} fallback={friendsEmpty}>
      {receivedRows.length === 0 || !shows('received') ? null : (
        <FriendsSection key="received" name="received" title={translate(language, 'friends.section.toAnswer')} count={receivedRows.length}>
          <ul ref={receivedFocus} data-request-list="received" data-discover-rise className="flex flex-col">
            <ExitPresence scope="received">
              {receivedRows.map((request) => (
                <FriendRequestRow key={request.id} language={language} request={request} bucket="received" now={now} caption={levelCaption(request, 'incoming')} handlers={requestRowHandlers} />
              ))}
            </ExitPresence>
            {listFooter(receivedTail, receivedRows.length)}
          </ul>
        </FriendsSection>
      )}
      {(friends.length === 0 && pendingRows.length === 0) || !shows('friends') || !friendsCatalogReady ? null : (
        <ExitBlock key="friends">
        <DiscoverFriendsSection
          language={language}
          friends={friends}
          viewerId={viewerId}
          now={now}
          searching={searching}
          frame={frame}
          writingId={writingId}
          deps={deps}
          onWrite={onMessage}
          announce={announce}
          pending={
            pendingRows.length === 0
              ? null
              : {
                  count: pendingRows.length,
                  rows: (
                    <ul ref={sentFocus} data-request-list="sent" data-discover-rise className="flex flex-col">
                      <ExitPresence scope="sent">
                        {pendingRows.map((request) => (
                          <FriendRequestRow key={request.id} language={language} request={request} bucket="sent" now={now} caption={levelCaption(request, 'outgoing')} handlers={requestRowHandlers} />
                        ))}
                      </ExitPresence>
                      {listFooter(sentTail, sentRows.length)}
                    </ul>
                  ),
                }
          }
        />
        </ExitBlock>
      )}
      {suggestionRows.length === 0 || !shows('suggestions') ? null : (
        <FriendsSection key="suggestions" name="suggestions" title={translate(language, 'friends.section.suggestions')}>
          <ul ref={suggestionFocus} data-suggestion-list data-discover-rise className="flex flex-col gap-2 pt-1">
            <ExitPresence scope="suggestions">
            {suggestionRows.map((row) => (
              <SuggestionPersonRow
                key={row.person.id}
                language={language}
                person={row.person}
                reason={row.reason}
                look={row.look}
                relationship={row.relationship}
                handlers={handlers}
                onMessage={onMessage}
                onDismiss={onDismiss}
                onOpenProfile={onOpenProfile}
                writingId={writingId}
              />
            ))}
            </ExitPresence>
          </ul>
        </FriendsSection>
      )}
    </ExitPresence>
  );

  const panels: Readonly<Record<FriendsView, () => ReactNode>> = {
    friends: () => (
      <section data-friends-list className="flex flex-1 flex-col gap-2 pb-8">
        {searchBody === null ? null : <div className="grid gap-2 px-4">{searchBody}</div>}
        {chips}
        {phonePrompt.visible && !searching && showsAllOnlyContent(rail) ? (
          <div className="px-4">
            <PhoneAddPrompt language={language} deps={phonePrompt.deps} onDismiss={phonePrompt.dismiss} onVerified={phonePrompt.verified} />
          </div>
        ) : null}
        {searching
          ? null
          : listBody(received, sectionCount, sections)}
        {showsAllOnlyContent(rail) ? (
          <InviteCard language={language} email={email} sentTo={invite.sentTo} status={invite.status} onEmailChange={setEmail} onSubmit={submitInvite} />
        ) : null}
      </section>
    ),
    circles: () => (
      <Suspense fallback={<DiscoverSkeleton />}>
        <CirclesPanel
          language={language}
          enabled={enabled}
          online={online}
          now={now}
          received={receivedRows}
          sent={sentRows}
          accepted={acceptedRows}
          requestHandlers={circleHandlers}
          onRaise={onRaise}
          onFindContacts={() => navigate(href('discover'))}
          onRename={onRename}
        />
      </Suspense>
    ),
    blocked: () => (
      <section data-discover-blocked className="flex flex-1 flex-col">
        {listBody(
          blocked,
          blockedRows.length,
          <ExitPresence
            scope="blocked-list"
            fallback={<DiscoverEmpty data="blocked" glyph={<DiscoverGlyph name="handPalm" size={44} />} title={translate(language, 'discover.blocked.empty.title')} />}
          >
            {blockedRows.length === 0 ? null : (
              <BlockedList key="list" listRef={blockedFocus}>
                <ExitPresence scope="blocked">
                  {blockedRows.map((person) => (
                    <BlockedPersonRow key={person.id} language={language} person={person} onUnblock={setUnblockTarget} />
                  ))}
                </ExitPresence>
                {listFooter(blockedTail, blockedRows.length)}
              </BlockedList>
            )}
          </ExitPresence>,
        )}
      </section>
    ),
  };

  const lead = view === 'blocked' ? blocked : view === 'friends' ? received : null;
  const loading = lead !== null && coldStateOf(lead) === 'loading';

  return (
    <main className="relative flex h-dvh flex-col overflow-hidden pt-safe">
      <DiscoverHeader language={language} view={view} />
      <PullIndicator phase={pull.phase} offsetPx={pull.offsetPx} reducedMotion={pull.reducedMotion} />
      <div
        ref={frame}
        id="contenu"
        data-discover-panel={view}
        className="scrollbar-none overscroll-contain flex flex-1 flex-col overflow-y-auto pb-safe"
        style={pullTransform(pull.phase, pull.offsetPx)}
        {...(loading ? { 'aria-busy': true } : {})}
      >
        <div aria-hidden="true" className="shrink-0" style={{ height: DISCOVER_TOP_RESERVE }} />
        {view === 'friends' ? (
          <div data-discover-search-sticky className="sticky z-10 shrink-0 px-4 pb-2" style={{ top: 0, backgroundColor: 'var(--color-ios-surface)' }}>
            <DiscoverSearchField language={language} value={typed} onChange={setTyped} />
          </div>
        ) : null}
        {panels[view]()}
      </div>
      {/* LA PASTILLE D'ANNONCE VIT DANS `components/live-announcement.tsx`
          depuis la revue #7083 : elle était écrite ici et, en `sr-only`
          inconditionnel, une seconde fois sur `/u/` — mêmes clés, même hook,
          deux produits. Le motif que les 40 surfaces restantes vont copier n'a
          plus qu'un site. */}
      <LiveAnnouncement text={announcer.text} tone={announcer.tone} marker="discover" />
      {/* **UNE SEULE CONFIRMATION, PARTOUT** (revue-correction #6149, défaut
          majeur 2, issue #7858) — `UnblockConfirm` était la SECONDE des trois
          copies divergentes, blanc sur `--color-warning` mêlé de noir. */}
      {ritualTarget === null ? null : (
        <Suspense fallback={null}>
          <BloodRitualDialog language={language} userId={ritualTarget.userId} name={ritualTarget.name} onFinished={closeRitual} />
        </Suspense>
      )}
      {unblockTarget === null ? null : (
        <ConfirmDialog
          name="unblock"
          title={translate(language, 'discover.blocked.confirm.title')}
          body={translate(language, 'discover.blocked.confirm.body', {
            name: personNameOf(unblockTarget, translate(language, 'discover.unknown')),
          })}
          cancelLabel={translate(language, 'discover.blocked.confirm.cancel')}
          confirmLabel={translate(language, 'discover.blocked.unblock')}
          tone="destructive"
          onCancel={closeConfirm}
          onConfirm={confirmUnblock}
        />
      )}
    </main>
  );
}

type PagedList = ListQuery & Parameters<typeof paginationStateOf>[0];
type ListTail = { readonly state: ReturnType<typeof paginationStateOf>; readonly observe: (node: Element | null) => void; readonly retry: () => void };

/** La queue d'UNE liste paginée de l'écran : son état, sa sentinelle, sa reprise. */
function useListTail(root: { readonly current: HTMLElement | null }, list: PagedList, active: boolean): ListTail {
  const state = paginationStateOf(list);
  const { observe } = useLoadMoreSentinel({
    root,
    rootMargin: loadMoreRootMargin(PERSON_ROW_HEIGHT),
    enabled: active && list.data !== undefined && state === 'idle',
    onReach: () => void list.fetchNextPage(),
  });
  return { state, observe, retry: () => void list.fetchNextPage() };
}
