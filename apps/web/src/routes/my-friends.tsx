import type { UserPresenceStatus } from '@meeshy/shared/utils/user-presence';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useCallback, useMemo, useRef, useState, type RefObject } from 'react';
import { useStore } from 'zustand/react';

import { MeeshyNote } from '@/components/kit/meeshy-note';
import { MeeshyPersonRowSkeleton } from '@/components/kit/meeshy-person-row';
import { MeeshySectionHeader } from '@/components/kit/meeshy-section-header';
import { MeeshyStateBlock } from '@/components/kit/meeshy-state-block';
import { LiveAnnouncement } from '@/components/live-announcement';
import { PullIndicator } from '@/components/pull-indicator';
import { apiDeps } from '@/lib/api/deps';
import { createDirectConversation } from '@/lib/api/conversations';
import type { FriendActionDeps } from '@/lib/api/friend-actions';
import { flattenFriendRequests, friendRequestsQueryOptions, type PersonSummary } from '@/lib/api/friend-requests';
import { appQueryClient } from '@/lib/api/query-client';
import { relationLinksQueryOptions } from '@/lib/api/relations';
import { sessionStore } from '@/lib/api/session';
import { resolveViewer } from '@/lib/api/viewer';
import { isFriendsSearch, matchingFriends, myFriendsBodyOf, myFriendsOf, type MyFriend } from '@/lib/discover/my-friends';
import { translate } from '@/lib/i18n-catalog';
import { translateMyFriends } from '@/lib/i18n-my-friends-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { useMyFriendsCatalog } from '@/lib/use-my-friends-catalog';
import { coldStateOf } from '@/lib/view/cold-state';
import { PULL_THRESHOLD, pullTransform } from '@/lib/view/pull-to-refresh';
import { useTapGate } from '@/lib/view/tap-gate';
import { useExhaustPages } from '@/lib/view/use-exhaust-pages';
import { useLiveAnnouncer, type AnnouncementTone } from '@/lib/view/use-live-announcer';
import { useMinute } from '@/lib/view/use-minute';
import { usePresencesOfUsers } from '@/lib/view/use-presence';
import { usePullToRefresh } from '@/lib/view/use-pull-to-refresh';
import { useScrollportMemory } from '@/lib/view/use-scrollport-memory';
import { DISCOVER_TOP_RESERVE, DiscoverGlyph, DiscoverHeader, DiscoverSearchField } from '@/routes/discover-parts';
import { FriendsAlphaRows } from '@/routes/discover-friends';
import { href, navigate } from '@/routes/route-table';

/**
 * **« MES AMIS »** (#21589) — V2 de la planche `docs/product/vues-complexes-vue-finale.md`,
 * miroir de `MyFriendsScreen` + `ContactsListTab` (`apps/ios/Meeshy/Features/Contacts/`).
 * À l'adresse `/discover/friends`, servie pour les liens existants : la vue Amis
 * porte désormais ses amis dans sa section « Amis » (#22495, G1), comme iOS.
 *
 * - **Cache d'abord** : le panier `accepted` (déjà lu par l'index de relation de
 *   la vue Amis) et `GET /relations` sont persistés (`query-client.ts`) et se
 *   peignent au premier rendu ; le squelette n'existe que sur cache vide. Hors
 *   ligne ou en échec sur cache non vide, la liste reste et une note le dit.
 * - **Chaque ligne est celle d'un ami** (#22495, A1–A9, `FriendRow`, la même
 *   que la section « Amis » de la vue Amis, comme `ContactsListTab` iOS) :
 *   l'avatar du kit et sa présence VIVANTE (la carte de `presence-store.ts`,
 *   jamais le cache persisté, D-60), la batterie, l'écoute en orbite, le nom et
 *   sa flamme, « @pseudo », le détail, et « Écrire », qui ouvre ou crée le
 *   direct. Toucher la ligne ouvre le profil (`peekProfile`, sinon `/u/`) ;
 *   l'appui long et le clic droit ouvrent son aperçu, où vit « Renommer » (B2).
 * - **Rangés par lettre** (C1–C5), l'index A…Z à droite quand la liste défile
 *   et qu'aucune recherche ne court.
 * - **Une seule section, « Sur Meeshy »** : le web n'a pas de carnet (D-62), donc
 *   ni « Carnet sur Meeshy » ni « À inviter » — et moins de trois sections, pas
 *   de rail (loi 15). La recherche filtre la liste sur place dès deux caractères.
 */

const ANNOUNCE_MS = 4000;
const SKELETON_ROWS = [0, 1, 2, 3] as const;

export default function MyFriendsScreen() {
  const language = currentInterfaceLanguage();
  const catalogReady = useMyFriendsCatalog(language);
  const frame = useRef<HTMLDivElement | null>(null);
  useScrollportMemory(frame);
  const online = useOnline();
  const session = useStore(sessionStore, (state) => state.session);
  const enabled = apiDeps.source === 'fixtures' || session.status === 'authenticated';
  const viewerId = resolveViewer({ source: apiDeps.source, session }).id ?? null;

  const accepted = useInfiniteQuery({ ...friendRequestsQueryOptions(apiDeps, 'accepted'), enabled }, appQueryClient);
  useExhaustPages(accepted, enabled);
  const links = useQuery({ ...relationLinksQueryOptions(apiDeps), enabled }, appQueryClient);
  const acceptedRows = useMemo(() => flattenFriendRequests(accepted.data), [accepted.data]);
  const friends = useMemo(() => myFriendsOf({ viewerId, accepted: acceptedRows, links: links.data ?? [] }), [viewerId, acceptedRows, links.data]);

  const [typed, setTyped] = useState('');
  const shown = useMemo(() => matchingFriends(friends, typed), [friends, typed]);
  const presences = usePresencesOfUsers(useMemo(() => shown.map((friend) => friend.person.id), [shown]));

  const minute = useMinute();
  const now = useMemo(() => new Date(minute * 60_000), [minute]);
  const announcer = useLiveAnnouncer(ANNOUNCE_MS);
  const { announce } = announcer;
  const admitTap = useTapGate();
  const [writingId, setWritingId] = useState<string | null>(null);
  const onWrite = useCallback(
    (person: PersonSummary) => {
      if (!admitTap()) return;
      if (!navigator.onLine) {
        announce(translate(language, 'discover.announce.offline'), 'error');
        return;
      }
      setWritingId(person.id);
      void createDirectConversation(apiDeps, person.id).then((result) => {
        setWritingId(null);
        if (result.ok) navigate(href('thread', { conversation: result.data.id }));
        else announce(translate(language, 'discover.announce.messageFailed'), 'error');
      });
    },
    [admitTap, announce, language],
  );
  const deps: FriendActionDeps = useMemo(
    () => ({ ...apiDeps, queryClient: appQueryClient, isOnline: () => navigator.onLine, viewerId: () => viewerId }),
    [viewerId],
  );
  const onRefresh = useCallback(() => Promise.all([accepted.refetch(), links.refetch()]).then(() => undefined), [accepted, links]);
  const pull = usePullToRefresh({ root: frame, onRefresh, threshold: PULL_THRESHOLD });

  const body = myFriendsBodyOf({ cold: coldStateOf(accepted), total: friends.length, shown: shown.length });
  const stale = body !== 'loading' && body !== 'error' && body !== 'offline' && (!online || accepted.isError);

  if (!catalogReady) return <main className="relative flex h-dvh flex-col overflow-hidden pt-safe" />;

  const title = translateMyFriends(language, 'myFriends.title');
  return (
    <main className="relative flex h-dvh flex-col overflow-hidden pt-safe">
      <DiscoverHeader language={language} title={title} />
      <PullIndicator phase={pull.phase} offsetPx={pull.offsetPx} reducedMotion={pull.reducedMotion} />
      <div
        ref={frame}
        id="contenu"
        data-my-friends={body}
        className="scrollbar-none overscroll-contain flex flex-1 flex-col overflow-y-auto pb-safe"
        style={pullTransform(pull.phase, pull.offsetPx)}
        {...(body === 'loading' ? { 'aria-busy': true } : {})}
      >
        <div aria-hidden="true" className="shrink-0" style={{ height: DISCOVER_TOP_RESERVE }} />
        <div data-discover-search-sticky className="sticky z-10 shrink-0 px-4 pb-2" style={{ top: 0, backgroundColor: 'var(--color-ios-surface)' }}>
          <DiscoverSearchField language={language} value={typed} onChange={setTyped} label={translateMyFriends(language, 'myFriends.search.label')} />
        </div>
        <section className="flex flex-1 flex-col gap-2 pb-8">
          {stale ? (
            <div data-my-friends-stale className="px-4">
              <MeeshyNote kind="warn" form="band" text={translate(language, online ? 'discover.error.title' : 'discover.offline.title')} detail={translate(language, online ? 'discover.error.body' : 'discover.offline.body')} />
            </div>
          ) : null}
          <MyFriendsBody
            language={language}
            body={body}
            friends={shown}
            presences={presences}
            query={typed.trim()}
            searching={isFriendsSearch(typed)}
            onRetry={() => void accepted.refetch()}
            onWrite={onWrite}
            writingId={writingId}
            viewerId={viewerId}
            now={now}
            frame={frame}
            deps={deps}
            announce={announce}
          />
        </section>
      </div>
      <LiveAnnouncement text={announcer.text} tone={announcer.tone} marker="myFriends" />
    </main>
  );
}

export type MyFriendsBodyProps = {
  readonly language: InterfaceLanguage;
  readonly body: ReturnType<typeof myFriendsBodyOf>;
  readonly friends: readonly MyFriend[];
  readonly presences: readonly UserPresenceStatus[];
  readonly query: string;
  readonly searching: boolean;
  readonly onRetry: () => void;
  readonly onWrite: (person: PersonSummary) => void;
  readonly writingId: string | null;
  readonly viewerId: string | null;
  readonly now: Date;
  /** Le cadre qui défile : l'index A…Z y mène à la lettre touchée. */
  readonly frame: RefObject<HTMLDivElement | null>;
  readonly deps: FriendActionDeps;
  readonly announce: (text: string, tone?: AnnouncementTone) => void;
};

/**
 * Ce que l'écran peint sous la recherche, état par état — PUR (primitives en
 * props) : `routes/my-friends.test.tsx` le rend sans requête. Le catalogue
 * « Mes amis » doit être chargé.
 */
export function MyFriendsBody({ language, body, friends, presences, query, searching, onRetry, onWrite, writingId, viewerId, now, frame, deps, announce }: MyFriendsBodyProps) {
  switch (body) {
    case 'loading':
      return (
        <div data-my-friends-skeleton aria-hidden="true">
          {SKELETON_ROWS.map((row) => (
            <MeeshyPersonRowSkeleton key={row} />
          ))}
        </div>
      );
    case 'error':
      return (
        <MeeshyStateBlock
          kind="error"
          title={translate(language, 'discover.error.title')}
          message={translate(language, 'discover.error.body')}
          primary={{ title: translate(language, 'discover.retry'), perform: onRetry }}
        />
      );
    case 'offline':
      return (
        <MeeshyStateBlock
          kind="offline"
          title={translate(language, 'discover.offline.title')}
          message={translate(language, 'discover.offline.cold.body')}
          primary={{ title: translate(language, 'discover.retry'), perform: onRetry }}
        />
      );
    case 'empty':
      return (
        <MeeshyStateBlock
          kind="empty"
          title={translateMyFriends(language, 'myFriends.empty.title')}
          message={translateMyFriends(language, 'myFriends.empty.message')}
          glyph={<DiscoverGlyph name="userCheck" size={28} />}
          primary={{ title: translateMyFriends(language, 'myFriends.empty.action'), perform: () => navigate(href('discover')) }}
        />
      );
    case 'noMatch':
      return <MeeshyStateBlock kind="empty" size="compact" title={translateMyFriends(language, 'myFriends.search.empty', { query })} />;
    case 'list':
      return (
        <FriendsList
          language={language}
          friends={friends}
          presences={presences}
          searching={searching}
          onWrite={onWrite}
          writingId={writingId}
          viewerId={viewerId}
          now={now}
          frame={frame}
          deps={deps}
          announce={announce}
        />
      );
  }
}

function FriendsList({
  language,
  friends,
  presences,
  searching,
  onWrite,
  writingId,
  viewerId,
  now,
  frame,
  deps,
  announce,
}: Pick<MyFriendsBodyProps, 'language' | 'friends' | 'presences' | 'searching' | 'onWrite' | 'writingId' | 'viewerId' | 'now' | 'frame' | 'deps' | 'announce'>) {
  const heading = translateMyFriends(language, 'myFriends.section.onMeeshy');
  const presenceOf = useMemo(() => {
    const byId = new Map(friends.map((friend, index) => [friend.person.id, presences[index] ?? 'offline'] as const));
    return (userId: string): UserPresenceStatus => byId.get(userId) ?? 'offline';
  }, [friends, presences]);
  return (
    <section data-my-friends-section="on-meeshy" className="flex flex-col">
      <div className="px-5 pt-2">
        <MeeshySectionHeader title={heading} count={friends.length} level={2} />
      </div>
      <FriendsAlphaRows
        language={language}
        friends={friends}
        presenceOf={presenceOf}
        viewerId={viewerId}
        now={now}
        searching={searching}
        frame={frame}
        writingId={writingId}
        deps={deps}
        onWrite={onWrite}
        announce={announce}
        listLabel={heading}
        listData={{ 'data-my-friends-list': '', ...(searching ? { 'data-searching': '' } : {}) }}
      />
    </section>
  );
}
