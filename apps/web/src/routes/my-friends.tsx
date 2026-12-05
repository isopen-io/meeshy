import { colorForName } from '@meeshy/shared/utils/conversation-colors';
import type { UserPresenceStatus } from '@meeshy/shared/utils/user-presence';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand/react';

import { MeeshyBadge } from '@/components/kit/meeshy-badge';
import { MeeshyGlassButton } from '@/components/kit/meeshy-glass-button';
import { MeeshyNote } from '@/components/kit/meeshy-note';
import { MeeshyPersonRow, MeeshyPersonRowSkeleton } from '@/components/kit/meeshy-person-row';
import { MeeshySectionHeader } from '@/components/kit/meeshy-section-header';
import { MeeshyStateBlock } from '@/components/kit/meeshy-state-block';
import { ContactRenameDialog } from '@/components/contact-rename-dialog';
import { GlyphSvg } from '@/components/glyph';
import { ROW_MENU_GLYPHS } from '@/components/glyphs-row-menu';
import { LiveAnnouncement } from '@/components/live-announcement';
import { RingedAvatar } from '@/components/peer-avatar';
import { PullIndicator } from '@/components/pull-indicator';
import { apiDeps } from '@/lib/api/deps';
import { createDirectConversation } from '@/lib/api/conversations';
import { cleanContactName } from '@/lib/api/contact-name';
import { performRenameContact, type FriendActionDeps } from '@/lib/api/friend-actions';
import { flattenFriendRequests, friendRequestsQueryOptions, type PersonSummary } from '@/lib/api/friend-requests';
import { appQueryClient } from '@/lib/api/query-client';
import { relationLinksQueryOptions } from '@/lib/api/relations';
import { sessionStore } from '@/lib/api/session';
import { resolveViewer } from '@/lib/api/viewer';
import { isFriendsSearch, matchingFriends, myFriendsBodyOf, myFriendsOf, presenceWordOf, type MyFriend } from '@/lib/discover/my-friends';
import { personNameOf, profileNameOf, shownNameOf } from '@/lib/discover/view';
import { translate } from '@/lib/i18n-catalog';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import { translateMyFriends } from '@/lib/i18n-my-friends-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { relationLevelIcon, relationLevelLabel, relationLevelTint } from '@/lib/relations/level-labels';
import { useCirclesCatalog } from '@/lib/use-circles-catalog';
import { useMyFriendsCatalog } from '@/lib/use-my-friends-catalog';
import { coldStateOf } from '@/lib/view/cold-state';
import { initialsOf } from '@/lib/view/conversation';
import { peekProfile } from '@/lib/view/profile-peek';
import { PULL_THRESHOLD, pullTransform } from '@/lib/view/pull-to-refresh';
import { useTapGate } from '@/lib/view/tap-gate';
import { useExhaustPages } from '@/lib/view/use-exhaust-pages';
import { useLiveAnnouncer } from '@/lib/view/use-live-announcer';
import { usePresencesOfUsers } from '@/lib/view/use-presence';
import { usePullToRefresh } from '@/lib/view/use-pull-to-refresh';
import { useScrollportMemory } from '@/lib/view/use-scrollport-memory';
import { DISCOVER_TOP_RESERVE, DiscoverGlyph, DiscoverHeader, DiscoverSearchField } from '@/routes/discover-parts';
import { href, navigate } from '@/routes/route-table';

/**
 * **« MES AMIS »** (#21589) — V2 de la planche `docs/product/vues-complexes-vue-finale.md`,
 * miroir de `MyFriendsScreen` + `ContactsListTab` (`apps/ios/Meeshy/Features/Contacts/`).
 * À l'adresse `/discover/friends`, ouverte par la tuile « Amis » de la vue Amis.
 *
 * - **Cache d'abord** : le panier `accepted` (déjà lu par l'index de relation de
 *   la vue Amis) et `GET /relations` sont persistés (`query-client.ts`) et se
 *   peignent au premier rendu ; le squelette n'existe que sur cache vide. Hors
 *   ligne ou en échec sur cache non vide, la liste reste et une note le dit.
 * - **Chaque ligne** : l'avatar et sa présence VIVANTE (la carte de
 *   `presence-store.ts`, jamais le cache persisté, D-60), le nom, le niveau du
 *   lien (`RELATION_LEVEL_LABELS`), et « Écrire », qui ouvre ou crée le direct
 *   comme les suggestions de la vue Amis. Toucher la ligne ouvre le profil,
 *   comme ailleurs (`peekProfile`, sinon `/u/`).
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
  const circlesReady = useCirclesCatalog(language);
  const deps: FriendActionDeps = useMemo(
    () => ({ ...apiDeps, queryClient: appQueryClient, isOnline: () => navigator.onLine, viewerId: () => viewerId }),
    [viewerId],
  );
  const [renaming, setRenaming] = useState<PersonSummary | null>(null);
  const onRename = useCallback((person: PersonSummary) => setRenaming(person), []);
  const closeRename = useCallback(() => setRenaming(null), []);
  const saveRename = useCallback(
    (name: string | null) => {
      const person = renaming;
      setRenaming(null);
      if (person === null || name === cleanContactName(shownNameOf(person))) return;
      void performRenameContact({ userId: person.id, name, deps }).then((outcome) => {
        if (outcome !== 'done') announce(translateCircles(language, outcome === 'offline' ? 'circles.rename.offline' : 'circles.rename.failed'), 'error');
      });
    },
    [renaming, deps, announce, language],
  );
  const onOpen = useCallback((person: PersonSummary) => {
    if (!peekProfile(person.username)) navigate(href('userProfile', { username: person.username }));
  }, []);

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
            onOpen={onOpen}
            onWrite={onWrite}
            writingId={writingId}
            renameLabel={circlesReady ? translateCircles(language, 'circles.rename.action') : null}
            onRename={onRename}
          />
        </section>
      </div>
      <LiveAnnouncement text={announcer.text} tone={announcer.tone} marker="myFriends" />
      {renaming === null || !circlesReady ? null : (
        <ContactRenameDialog language={language} shownName={shownNameOf(renaming) ?? ''} profileName={profileNameOf(renaming)} onSave={saveRename} onCancel={closeRename} />
      )}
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
  readonly onOpen: (person: PersonSummary) => void;
  readonly onWrite: (person: PersonSummary) => void;
  readonly writingId: string | null;
  /** « Renommer » d'une ligne, déjà traduit ; `null` tant que le catalogue des cercles n'est pas là. */
  readonly renameLabel: string | null;
  readonly onRename: (person: PersonSummary) => void;
};

/**
 * Ce que l'écran peint sous la recherche, état par état — PUR (primitives en
 * props) : `routes/my-friends.test.tsx` le rend sans requête. Le catalogue
 * « Mes amis » doit être chargé.
 */
export function MyFriendsBody({ language, body, friends, presences, query, searching, onRetry, onOpen, onWrite, writingId, renameLabel, onRename }: MyFriendsBodyProps) {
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
          onOpen={onOpen}
          onWrite={onWrite}
          writingId={writingId}
          renameLabel={renameLabel}
          onRename={onRename}
        />
      );
  }
}

function FriendsList({
  language,
  friends,
  presences,
  searching,
  onOpen,
  onWrite,
  writingId,
  renameLabel,
  onRename,
}: Pick<MyFriendsBodyProps, 'language' | 'friends' | 'presences' | 'searching' | 'onOpen' | 'onWrite' | 'writingId' | 'renameLabel' | 'onRename'>) {
  const heading = translateMyFriends(language, 'myFriends.section.onMeeshy');
  return (
    <section data-my-friends-section="on-meeshy" className="flex flex-col">
      <div className="px-5 pt-2">
        <MeeshySectionHeader title={heading} count={friends.length} level={2} />
      </div>
      <ul data-my-friends-list aria-label={heading} {...(searching ? { 'data-searching': '' } : {})} className="flex flex-col">
        {friends.map((friend, index) => (
          <FriendRow
            key={friend.person.id}
            language={language}
            friend={friend}
            presence={presences[index] ?? 'offline'}
            onOpen={onOpen}
            onWrite={onWrite}
            writing={writingId === friend.person.id}
            renameLabel={renameLabel}
            onRename={onRename}
          />
        ))}
      </ul>
    </section>
  );
}

const FriendRow = memo(function FriendRow({
  language,
  friend,
  presence,
  onOpen,
  onWrite,
  writing,
  renameLabel,
  onRename,
}: {
  readonly language: InterfaceLanguage;
  readonly friend: MyFriend;
  readonly presence: UserPresenceStatus;
  readonly onOpen: (person: PersonSummary) => void;
  readonly onWrite: (person: PersonSummary) => void;
  readonly writing: boolean;
  readonly renameLabel: string | null;
  readonly onRename: (person: PersonSummary) => void;
}) {
  const { person, level } = friend;
  const name = personNameOf(person, translate(language, 'discover.unknown'));
  const levelLabel = level === null ? undefined : relationLevelLabel(language, level);
  const word = presenceWordOf(presence);
  const presenceLabel = word === null ? undefined : translateMyFriends(language, word === 'online' ? 'myFriends.presence.online' : 'myFriends.presence.recent');
  const handle = person.username === '' ? undefined : `@${person.username}`;
  const phrase = [name, levelLabel, presenceLabel, handle].filter((part): part is string => part !== undefined).join(', ');
  return (
    <li data-my-friend={person.id} data-level={level ?? 'none'} data-presence-word={word ?? 'none'}>
      <MeeshyPersonRow
        title={name}
        subtitle={handle}
        levelLabel={levelLabel}
        label={phrase}
        titleAccessory={
          level === null || levelLabel === undefined ? undefined : (
            <MeeshyBadge content={{ label: levelLabel }} leading={{ glyph: <span aria-hidden="true">{relationLevelIcon(level)}</span> }} surface="outline" tint={relationLevelTint(level)} />
          )
        }
        avatar={
          <RingedAvatar
            initials={initialsOf(name)}
            color={colorForName(name)}
            size={44}
            name={name}
            presence={presence}
            ringRef={person.ring ?? null}
            {...(person.avatar === null ? {} : { src: person.avatar })}
          />
        }
        {...(person.username === '' ? {} : { onPress: () => onOpen(person) })}
        {...(renameLabel === null ? {} : { trailingActions: [{ title: renameLabel, glyph: <GlyphSvg glyph={ROW_MENU_GLYPHS.pencilSimple} size={18} />, perform: () => onRename(person) }] })}
        trailing={
          <MeeshyGlassButton
            label={translate(language, 'friends.suggestions.messageLabel', { name })}
            glyph={<DiscoverGlyph name="chatCircle" size={20} />}
            size={40}
            glyphTint="var(--color-ios-brand)"
            data={{ 'data-my-friend-write': person.id }}
            busy={writing}
            onPress={() => onWrite(person)}
          />
        }
      />
    </li>
  );
});
