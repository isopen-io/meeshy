import { useQueries, useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { RelationRequestLevel } from '@meeshy/shared/types/relation';
import { RELATION_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/relation-event-names';
import { useEffect, useMemo, useState } from 'react';

import { apiDeps } from '@/lib/api/deps';
import { cleanContactName } from '@/lib/api/contact-name';
import type { FriendActionOutcome } from '@/lib/api/friend-actions';
import type { FriendRequestRecord, PersonSummary } from '@/lib/api/friend-requests';
import { FRIENDS_QUERY_PREFIX } from '@/lib/api/friends-keys';
import { publicProfileQueryOptions, type PublicProfileView } from '@/lib/api/public-profile';
import { appQueryClient } from '@/lib/api/query-client';
import { RELATION_PROGRESS_STALE_TIME, relationLinksQueryOptions, type RelationDeps, type RelationLink } from '@/lib/api/relations';
import { profileNameOf, shownNameOf } from '@/lib/discover/view';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import { useCirclesCatalog } from '@/lib/use-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { circleSections, listedLinks, pendingRaiseOf, raiseRequests } from '@/lib/relations/circles';
import { coldStateOf } from '@/lib/view/cold-state';
import { ExitPresence } from '@/lib/view/exit-presence';
import { ContactRenameDialog } from '@/components/contact-rename-dialog';
import { Glyph, GlyphSvg } from '@/components/glyph';
import { SETTINGS_GLYPHS } from '@/components/glyphs-settings';
import { InfoAlone } from '@/components/info-hint';
import { FEED_GLYPHS } from '@/components/glyphs-feed';
import {
  CircleLinkRow,
  CircleLinkSheet,
  CircleRequestsSection,
  CircleSectionHeader,
  CirclesErrorBanner,
} from '@/routes/discover-circles-parts';
import { DiscoverEmpty, DiscoverError, DiscoverOfflineNotice, DiscoverSkeleton } from '@/routes/discover-parts';
import { raiseCaption } from '@/routes/discover-raise-caption';
import { FriendRequestRow, type RequestRowHandlers } from '@/routes/friend-request-row';
import { Link } from '@/routes/route-table';

/**
 * **« MES CERCLES »** (#13938) — l'onglet « Cercles » de Découvrir, miroir de
 * `CirclesTab` + `CirclesViewModel` (`apps/ios/Meeshy/Features/Contacts/`,
 * branche `lot/ui-cercles-ios-13938`) : mes liens par niveau, ce qui manque pour
 * monter, mes demandes de montée.
 *
 * - **Cache d'abord** : `GET /relations` est persisté (`query-client.ts`) et se
 *   peint au premier rendu ; le squelette n'existe que sur cache vide. Un échec
 *   ou un hors-ligne sur cache non vide se dit au-dessus, la liste reste.
 * - **Une source par fait** : les demandes de montée sont une PROJECTION des
 *   paniers que la section « À répondre » lit déjà ; le cran en attente se lit dans
 *   le panier des envoyées, où le geste optimiste l'écrit au tap
 *   (`performSendRequest`).
 * - **Les noms** (#26653) : le panier des contacts et des demandes les porte
 *   déjà, avec le nom de mon carnet ; les autres viennent AVEC les liens
 *   (`?expand=identity`). La fiche publique (`/directory/people/:id`) ne nomme
 *   plus que qui la passerelle n'a pas joint, au plus quarante à la fois — iso
 *   `CirclePeopleDirectory` et `RelationsRepository.people`.
 * - **Le temps réel** : `relation:level-raised` relit la famille `['friends']`
 *   tant que l'onglet est monté (`watchLiveSocket`) ; les quatre événements de
 *   demande la relisent déjà depuis `socket.ts`.
 */

const PROFILE_FETCH_CAP = 40;

const personOfProfile = (view: PublicProfileView | undefined): PersonSummary | null =>
  view === undefined ? null : { id: view.profile.id, username: view.profile.username, displayName: view.profile.displayName, avatar: view.profile.avatar };

type CirclePeopleParams = {
  readonly deps: RelationDeps;
  readonly links: readonly RelationLink[];
  readonly reading: UseQueryResult<readonly RelationLink[]>;
  readonly rows: readonly FriendRequestRecord[];
  readonly enabled: boolean;
};

const byId = (people: readonly (PersonSummary | null | undefined)[]) =>
  people.flatMap((person) => (person === null || person === undefined ? [] : [[person.id, person] as const]));

/**
 * Qui sait nommer chaque personne d'un lien : les paniers d'abord (aucune requête, et le nom de mon carnet), puis
 * l'identité jointe à son lien, puis sa fiche publique. Une liste lue SANS les noms par une autre surface se redemande
 * avec eux, une fois ; la fiche n'est lue que si la passerelle n'a pas joint l'identité, ou si cette lecture échoue.
 */
function useCirclePeople({ deps, links, reading, rows, enabled }: CirclePeopleParams): ReadonlyMap<string, PersonSummary> {
  const { fetchStatus, isError, refetch } = reading;
  const known = useMemo(
    () => new Map([...byId(links.map((link) => link.identity)), ...byId(rows.flatMap((row) => [row.sender, row.receiver]))]),
    [links, rows],
  );
  const unnamed = useMemo(() => links.filter((link) => !known.has(link.userId)), [links, known]);
  const settled = fetchStatus === 'idle';
  const readWithoutNames = enabled && settled && !isError && unnamed.some((link) => link.identity === undefined);
  useEffect(() => {
    if (readWithoutNames) void refetch();
  }, [readWithoutNames, refetch]);
  const profiles = useQueries(
    {
      queries: unnamed.slice(0, PROFILE_FETCH_CAP).map(({ userId, identity }) => ({
        ...publicProfileQueryOptions({ ...deps, handle: userId }),
        enabled: enabled && (identity === null || (settled && isError)),
      })),
    },
    appQueryClient,
  );
  return useMemo(() => {
    const fetched = profiles.flatMap((query) => {
      const person = personOfProfile(query.data);
      return person === null ? [] : [[person.id, person] as const];
    });
    return new Map([...known, ...fetched]);
  }, [known, profiles]);
}

/** `relation:level-raised` — le lien a monté (ma demande acceptée, ou le rituel scellé) : la famille se relit. */
function useLevelRaisedLive(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    let stop: (() => void) | null = null;
    const invalidate = (): void => void appQueryClient.invalidateQueries({ queryKey: FRIENDS_QUERY_PREFIX });
    void import('@/lib/api/realtime').then(
      ({ watchLiveSocket }) => {
        if (!live) return;
        stop = watchLiveSocket((socket) => {
          socket.on(RELATION_SERVER_EVENTS.RELATION_LEVEL_RAISED, invalidate);
          return () => socket.off(RELATION_SERVER_EVENTS.RELATION_LEVEL_RAISED, invalidate);
        });
      },
      () => undefined,
    );
    return () => {
      live = false;
      stop?.();
    };
  }, [enabled]);
}

export type CirclesPanelProps = {
  readonly language: InterfaceLanguage;
  readonly enabled: boolean;
  readonly online: boolean;
  readonly now: Date;
  readonly received: readonly FriendRequestRecord[];
  readonly sent: readonly FriendRequestRecord[];
  readonly accepted: readonly FriendRequestRecord[];
  readonly requestHandlers: RequestRowHandlers;
  readonly onRaise: (person: PersonSummary, target: RelationRequestLevel) => void;
  readonly onFindContacts: () => void;
  /** Le nom que je donne à quelqu'un (#21417) : un texte le change, `null` le vide. */
  readonly onRename: (userId: string, name: string | null) => Promise<FriendActionOutcome>;
  readonly deps?: RelationDeps;
};

export function CirclesPanel(props: CirclesPanelProps) {
  const { language, enabled, online, now, received, sent, accepted, requestHandlers, onRaise, onFindContacts, onRename, deps = apiDeps } = props;
  const catalogReady = useCirclesCatalog(language);
  const query = useQuery({ ...relationLinksQueryOptions(deps, { identity: true }), staleTime: RELATION_PROGRESS_STALE_TIME, enabled }, appQueryClient);
  useLevelRaisedLive(enabled);
  const links = useMemo(() => listedLinks(query.data ?? []), [query.data]);
  const rows = useMemo(() => [...accepted, ...received, ...sent], [accepted, received, sent]);
  const people = useCirclePeople({ deps, links, reading: query, rows, enabled });
  const nameOf = (userId: string): string | null => shownNameOf(people.get(userId) ?? null);
  const sections = circleSections(links, nameOf);
  const raises = raiseRequests({ links, received, sent });
  const [opened, setOpened] = useState<RelationLink | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [renameNotice, setRenameNotice] = useState<string | null>(null);
  const personOf = (userId: string): PersonSummary | null => people.get(userId) ?? null;
  const openedPerson = opened === null ? null : personOf(opened.userId);
  const renamable = openedPerson !== null && openedPerson.contactName !== undefined;
  const closeSheet = (): void => {
    setOpened(null);
    setRenaming(false);
    setRenameNotice(null);
  };
  const saveName = (userId: string, name: string | null): void => {
    setRenaming(false);
    setRenameNotice(null);
    if (name === cleanContactName(shownNameOf(openedPerson))) return;
    void onRename(userId, name).then((outcome) => {
      if (outcome !== 'done') setRenameNotice(translateCircles(language, outcome === 'offline' ? 'circles.rename.offline' : 'circles.rename.failed'));
    });
  };
  const raise = (link: RelationLink, target: RelationRequestLevel): void =>
    onRaise(personOf(link.userId) ?? { id: link.userId, username: '', displayName: null, avatar: null }, target);

  if (!catalogReady) return <DiscoverSkeleton />;
  if (query.data === undefined) {
    const cold = coldStateOf(query);
    if (cold === 'error') return <DiscoverError language={language} online={online} onRetry={() => void query.refetch()} />;
    if (cold === 'offline') return <DiscoverOfflineNotice language={language} cold />;
    return <DiscoverSkeleton />;
  }
  if (links.length === 0) {
    return (
      <section data-circles-empty className="flex flex-1 flex-col">
        <DiscoverEmpty
          data="circles"
          glyph={<Glyph name="users" size={44} />}
          title={translateCircles(language, 'circles.empty.title')}
        >
          <p data-circles-empty-intro className="text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
            {translateCircles(language, 'circles.intro')}
          </p>
          <InfoAlone
            hint={{ label: translateCircles(language, 'circles.empty.question'), text: translateCircles(language, 'circles.empty.subtitle'), glyph: SETTINGS_GLYPHS.info }}
          />
        </DiscoverEmpty>
        <div className="flex justify-center pb-10">
          <button
            type="button"
            data-circles-find
            onClick={onFindContacts}
            className="btn-press grid place-items-center rounded-chip px-5 text-body font-semibold text-ios-on-brand focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{ minHeight: 44, backgroundColor: 'var(--ios-indigo-600)', outlineColor: 'var(--color-ios-brand)' }}
          >
            {translateCircles(language, 'circles.empty.action')}
          </button>
        </div>
      </section>
    );
  }

  const hasRaises = raises.incoming.length > 0 || raises.outgoing.length > 0;
  return (
    <section data-circles className="flex flex-col pb-8">
      {query.isError ? <CirclesErrorBanner language={language} onRetry={() => void query.refetch()} /> : online ? null : <DiscoverOfflineNotice language={language} cold={false} />}
      <p data-circles-intro className="px-5 pt-3 text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
        {translateCircles(language, 'circles.intro')}
      </p>
      <Link
        to="sharedLocations"
        data-circles-positions
        className="btn-press mx-5 mt-3 flex min-h-[44px] items-center gap-3 rounded-card px-4 text-body font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ backgroundColor: 'var(--color-panel)', color: 'var(--color-ios-ink)', border: '1px solid var(--color-border)', outlineColor: 'var(--color-ios-brand)' }}
      >
        <span aria-hidden="true" style={{ color: 'var(--color-ios-brand)' }}>
          <GlyphSvg glyph={FEED_GLYPHS.mapPin} size={18} />
        </span>
        <span className="min-w-0 flex-1 truncate">{translateCircles(language, 'positions.title')}</span>
        <GlyphSvg glyph={FEED_GLYPHS.caretRight} size={14} className="rtl:-scale-x-100" />
      </Link>
      <ExitPresence scope="circle-requests">
        {hasRaises ? (
          <CircleRequestsSection key="requests" title={translateCircles(language, 'circles.section.requests')}>
            <ExitPresence scope="circle-requests">
              {[
                ...raises.incoming.map((request) => (
                  <FriendRequestRow key={request.id} language={language} request={request} person={request.sender ?? personOf(request.senderId)} bucket="received" now={now} caption={raiseCaption(language, request, 'incoming')} handlers={requestHandlers} />
                )),
                ...raises.outgoing.map((request) => (
                  <FriendRequestRow key={request.id} language={language} request={request} person={request.receiver ?? personOf(request.receiverId)} bucket="sent" now={now} caption={raiseCaption(language, request, 'outgoing')} handlers={requestHandlers} />
                )),
              ]}
            </ExitPresence>
          </CircleRequestsSection>
        ) : null}
      </ExitPresence>
      {sections.map((section) => (
        <div key={section.level}>
          <CircleSectionHeader language={language} level={section.level} count={section.links.length} />
          <ul data-circle-list={section.level} className="flex flex-col">
            {section.links.map((link) => (
              <CircleLinkRow
                key={link.userId}
                language={language}
                link={link}
                person={personOf(link.userId)}
                pendingLevel={pendingRaiseOf(sent, link.userId)}
                now={now}
                onOpen={setOpened}
                onRaise={raise}
              />
            ))}
          </ul>
        </div>
      ))}
      {opened === null ? null : (
        <CircleLinkSheet
          language={language}
          link={opened}
          person={openedPerson}
          now={now}
          onClose={closeSheet}
          onRename={renamable ? () => setRenaming(true) : null}
          renameNotice={renameNotice}
        />
      )}
      {opened === null || !renaming ? null : (
        <ContactRenameDialog
          language={language}
          shownName={shownNameOf(openedPerson) ?? ''}
          profileName={profileNameOf(openedPerson)}
          onSave={(name) => saveName(opened.userId, name)}
          onCancel={() => setRenaming(false)}
        />
      )}
    </section>
  );
}
