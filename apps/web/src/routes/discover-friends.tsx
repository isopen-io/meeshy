import { Suspense, lazy, useCallback, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react';

import { AlphaIndexRail } from '@/components/alpha-index-rail';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ContactRenameDialog } from '@/components/contact-rename-dialog';
import { FriendRow } from '@/components/friend-row';
import { MeeshySectionHeader } from '@/components/kit/meeshy-section-header';
import { cleanContactName } from '@/lib/api/contact-name';
import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import { statusMoodsQueryOptions } from '@/lib/api/stories';
import { moodsByAuthor } from '@/lib/view/story-tray';
import { performBlock, performRenameContact, type FriendActionDeps } from '@/lib/api/friend-actions';
import type { PersonSummary } from '@/lib/api/friend-requests';
import { alphaGroupsOf, showsAlphaIndex, type AlphaLetter } from '@/lib/discover/alpha-index';
import { friendPresenceWordOf } from '@/lib/discover/friend-row';
import type { MyFriend } from '@/lib/discover/my-friends';
import { useFriendEngagements } from '@/lib/discover/use-friend-flames';
import { profileNameOf, shownNameOf } from '@/lib/discover/view';
import { translate } from '@/lib/i18n-catalog';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import { translateMyFriends } from '@/lib/i18n-my-friends-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { UserPresenceStatus } from '@meeshy/shared/utils/user-presence';
import { useCirclesCatalog } from '@/lib/use-circles-catalog';
import { localDayOf } from '@/lib/view/engagement-pill';
import { ExitPresence, useExitMotion } from '@/lib/view/exit-presence';
import type { AnnouncementTone } from '@/lib/view/use-live-announcer';
import { usePresencesOfUsers } from '@/lib/view/use-presence';
import { peekProfile } from '@/lib/view/profile-peek';
import { href, navigate } from '@/routes/route-table';

const FriendPreview = lazy(() => import('@/components/friend-preview'));

/**
 * **LA SECTION « AMIS » DE LA VUE AMIS** (#22495, G1, C1–C5, B1–B2) — les amis rangés par lettre (A…Z puis #, la
 * langue du lecteur, accents repliés), chaque groupe sous son en-tête de lettre, chaque ligne celle d'un ami
 * (`FriendRow`, A1–A9). À droite, l'index alphabétique, quand la liste est assez longue pour défiler et qu'aucune
 * recherche ne court. Sous les amis, « En attente » : les demandes envoyées (l'hôte les peint).
 *
 * L'appui long et le clic droit sur une ligne ouvrent son aperçu (chargé à la demande) ; « Renommer » et « Bloquer »
 * y passent par leurs dialogues, ici.
 */

export type DiscoverFriendsSectionProps = {
  readonly language: InterfaceLanguage;
  readonly friends: readonly MyFriend[];
  readonly viewerId: string | null;
  readonly now: Date;
  readonly searching: boolean;
  readonly frame: RefObject<HTMLDivElement | null>;
  readonly writingId: string | null;
  readonly deps: FriendActionDeps;
  readonly onWrite: (person: PersonSummary) => void;
  readonly announce: (text: string, tone?: AnnouncementTone) => void;
  /** « En attente » : les demandes envoyées, déjà peintes par l'hôte ; `null` quand il n'y en a pas. */
  readonly pending: { readonly count: number; readonly rows: ReactNode } | null;
};

const subscribeToCache = (listener: () => void): (() => void) => appQueryClient.getQueryCache().subscribe(listener);

/** L'humeur de chaque personne, lue dans le corpus des humeurs DÉJÀ en cache : aucune requête de son fait. */
function useCachedMoods(): (userId: string) => string | undefined {
  const key = statusMoodsQueryOptions(apiDeps).queryKey;
  const read = () => appQueryClient.getQueryData<Parameters<typeof moodsByAuthor>[0]>(key);
  const moods = useSyncExternalStore(subscribeToCache, read, read);
  return useMemo(() => {
    const byAuthor = moodsByAuthor(moods ?? []);
    return (userId: string) => byAuthor.get(userId);
  }, [moods]);
}

const letterId = (letter: AlphaLetter): string => `friends-letter-${letter === '#' ? 'others' : letter}`;

/** Ce que la liste groupée des amis demande à son hôte (la vue Amis, « Mes amis »). */
export type FriendsAlphaRowsProps = {
  readonly language: InterfaceLanguage;
  readonly friends: readonly MyFriend[];
  /** La présence vivante de chaque ami (la carte de `presence-store.ts`, lue par l'hôte). */
  readonly presenceOf: (userId: string) => UserPresenceStatus;
  readonly viewerId: string | null;
  readonly now: Date;
  readonly searching: boolean;
  readonly frame: RefObject<HTMLDivElement | null>;
  readonly writingId: string | null;
  readonly deps: FriendActionDeps;
  readonly onWrite: (person: PersonSummary) => void;
  readonly announce: (text: string, tone?: AnnouncementTone) => void;
  /** Le nom de la liste, déjà traduit. */
  readonly listLabel: string;
  /** Les marques de la liste pour les témoins et les gates. */
  readonly listData: Readonly<Record<`data-${string}`, string>>;
};

/**
 * **LES AMIS RANGÉS PAR LETTRE** (#22495, A, B, C) — le cœur partagé de la section « Amis » de la vue Amis et de « Mes
 * amis » (`/discover/friends`), comme `FriendRow` sert `ContactsListTab` et la vue Amis sur iOS : chaque groupe sous
 * son en-tête de lettre, chaque ligne celle d'un ami (`FriendRow`, A1–A9), l'index A…Z à droite quand la liste défile
 * et qu'aucune recherche ne court, et l'aperçu à l'appui long ou au clic droit, avec ses dialogues (« Renommer »,
 * « Bloquer »).
 */
export function FriendsAlphaRows({ language, friends, presenceOf, viewerId, now, searching, frame, writingId, deps, onWrite, announce, listLabel, listData }: FriendsAlphaRowsProps) {
  const groups = useMemo(
    () =>
      alphaGroupsOf(friends, {
        nameOf: (friend) => shownNameOf(friend.person),
        idOf: (friend) => friend.person.id,
        locale: language,
      }),
    [friends, language],
  );
  const engagementOf = useFriendEngagements(viewerId);
  const moodOf = useCachedMoods();
  const today = localDayOf(now.getTime());
  const circlesReady = useCirclesCatalog(language);

  const [preview, setPreview] = useState<{
    readonly friend: MyFriend;
    readonly anchor: HTMLElement;
  } | null>(null);
  const [renaming, setRenaming] = useState<PersonSummary | null>(null);
  const [blocking, setBlocking] = useState<PersonSummary | null>(null);

  const onOpen = useCallback((person: PersonSummary) => {
    if (person.username === '') return;
    if (!peekProfile(person.username, person)) navigate(href('userProfile', { username: person.username }));
  }, []);
  const onPreview = useCallback(
    (person: PersonSummary, anchor: HTMLElement) => {
      const friend = friends.find((candidate) => candidate.person.id === person.id);
      if (friend !== undefined) setPreview({ friend, anchor });
    },
    [friends],
  );
  const saveRename = (name: string | null): void => {
    const person = renaming;
    setRenaming(null);
    if (person === null || name === cleanContactName(shownNameOf(person))) return;
    void performRenameContact({ userId: person.id, name, deps }).then((outcome) => {
      if (outcome !== 'done') announce(translateCircles(language, outcome === 'offline' ? 'circles.rename.offline' : 'circles.rename.failed'), 'error');
    });
  };
  const confirmBlock = (): void => {
    const person = blocking;
    setBlocking(null);
    if (person === null) return;
    void performBlock({ person, deps }).then((outcome) => {
      if (outcome === 'done') announce(translate(language, 'userProfile.announce.blocked'));
      else announce(translate(language, outcome === 'offline' ? 'discover.announce.offline' : 'userProfile.announce.blockFailed'), 'error');
    });
  };

  const filled = groups.map((group) => group.letter);
  const indexed = showsAlphaIndex({
    rows: friends.length,
    letters: filled.length,
    searching,
  });
  const onJump = (letter: AlphaLetter): void => {
    frame.current?.querySelector(`#${letterId(letter)}`)?.scrollIntoView({ block: 'start' });
  };

  return (
    <>
      <div className="flex items-start" data-friends-grouped="">
        <ul {...listData} aria-label={listLabel} className="flex min-w-0 flex-1 flex-col">
          {groups.map((group) => (
            <li key={group.letter} data-alpha-group={group.letter}>
              <div id={letterId(group.letter)} role="heading" aria-level={3} className="alpha-letter" data-alpha-letter={group.letter}>
                {group.letter === '#' ? <span aria-label={translateMyFriends(language, 'myFriends.index.others')}>#</span> : group.letter}
              </div>
              <ul className="flex flex-col">
                {group.items.map((friend) => {
                  const presence = presenceOf(friend.person.id);
                  return (
                  <li key={friend.person.id} data-my-friend={friend.person.id} data-level={friend.level ?? 'none'} data-presence-word={friendPresenceWordOf(presence) ?? 'none'}>
                    <FriendRow
                      language={language}
                      person={friend.person}
                      level={friend.level}
                      presence={presence}
                      now={now}
                      today={today}
                      engagement={engagementOf(friend.person.id)}
                      mood={moodOf(friend.person.id)}
                      writing={writingId === friend.person.id}
                      onOpen={onOpen}
                      onWrite={onWrite}
                      onPreview={onPreview}
                    />
                  </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
        {indexed ? (
          <AlphaIndexRail filled={filled} label={translateMyFriends(language, 'myFriends.index.label')} othersLabel={translateMyFriends(language, 'myFriends.index.others')} onJump={onJump} />
        ) : null}
      </div>
      {preview === null ? null : (
        <Suspense fallback={null}>
          <FriendPreview
            language={language}
            person={preview.friend.person}
            level={preview.friend.level}
            presence={presenceOf(preview.friend.person.id)}
            now={now}
            today={today}
            engagement={engagementOf(preview.friend.person.id)}
            mood={moodOf(preview.friend.person.id)}
            restoreFocusTo={preview.anchor.querySelector<HTMLElement>('[data-friend-row-hit]') ?? preview.anchor}
            onClose={() => setPreview(null)}
            onWrite={onWrite}
            onRename={setRenaming}
            onBlock={setBlocking}
            announce={announce}
          />
        </Suspense>
      )}
      {renaming === null || !circlesReady ? null : (
        <ContactRenameDialog language={language} shownName={shownNameOf(renaming) ?? ''} profileName={profileNameOf(renaming)} onSave={saveRename} onCancel={() => setRenaming(null)} />
      )}
      {blocking === null ? null : (
        <ConfirmDialog
          name="block-friend"
          title={translateMyFriends(language, 'myFriends.block.title', {
            name: shownNameOf(blocking) ?? blocking.username,
          })}
          body={translateMyFriends(language, 'myFriends.block.body')}
          cancelLabel={translate(language, 'discover.blocked.confirm.cancel')}
          confirmLabel={translateMyFriends(language, 'myFriends.menu.block')}
          tone="destructive"
          onCancel={() => setBlocking(null)}
          onConfirm={confirmBlock}
        />
      )}
    </>
  );
}

function PendingSection({ title, count, level, rows }: { readonly title: string; readonly count: number; readonly level: 2 | 3; readonly rows: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  useExitMotion(ref);
  return (
    <section ref={ref} data-friends-section="sent" aria-labelledby="friends-section-sent" className="flex flex-col" style={{ scrollMarginTop: 8 }}>
      <div id="friends-section-sent" tabIndex={-1} className="px-5 pt-3 pb-1 outline-none">
        <MeeshySectionHeader title={title} count={count} level={level} />
      </div>
      {rows}
    </section>
  );
}

export function DiscoverFriendsSection({ language, friends, viewerId, now, searching, frame, writingId, deps, onWrite, announce, pending }: DiscoverFriendsSectionProps) {
  const ids = useMemo(() => friends.map((friend) => friend.person.id), [friends]);
  const presences = usePresencesOfUsers(ids);
  const presenceOf = useMemo(() => {
    const byId = new Map(ids.map((id, index) => [id, presences[index] ?? 'offline'] as const));
    return (userId: string): UserPresenceStatus => byId.get(userId) ?? 'offline';
  }, [ids, presences]);
  const heading = translate(language, 'friends.title');
  /* « En attente » vit sous les amis ; sans ami, elle est seule et prend le niveau d'une section. Sa dernière
     demande annulée, elle se replie avant de quitter le DOM, comme une section de la vue Amis. */
  const pendingSection = (level: 2 | 3): ReactNode => (
    <ExitPresence scope="friends-pending">
      {pending === null ? null : <PendingSection key="sent" title={translate(language, 'discover.connection.pending')} count={pending.count} level={level} rows={pending.rows} />}
    </ExitPresence>
  );
  if (friends.length === 0) return pendingSection(2);

  return (
    <section data-friends-section="friends" aria-labelledby="friends-section-friends" className="flex flex-col" style={{ scrollMarginTop: 8 }}>
      <div id="friends-section-friends" tabIndex={-1} data-friends-section-heading className="px-5 pt-4 pb-1 outline-none">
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
        listData={{ 'data-friends-list-grouped': '' }}
      />
      {pendingSection(3)}
    </section>
  );
}
