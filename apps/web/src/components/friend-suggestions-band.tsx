import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { useStore } from 'zustand/react';
import { compareRelationLevel } from '@meeshy/shared/types/relation';

import { FriendSuggestionsStrip, type SuggestionRow } from '@/components/friend-suggestions-strip';
import { apiDeps } from '@/lib/api/deps';
import { performRespondToRequest, performSendRequest, type FriendActionOutcome } from '@/lib/api/friend-actions';
import { flattenFriendRequests, friendRequestsQueryOptions, type FriendRequestRecord, type PersonSummary } from '@/lib/api/friend-requests';
import { appQueryClient } from '@/lib/api/query-client';
import { relationLinksQueryOptions } from '@/lib/api/relations';
import { sessionStore } from '@/lib/api/session';
import { resolveViewer } from '@/lib/api/viewer';
import { useDismissSuggestion, useFriendActionDeps, useFriendSuggestions } from '@/lib/discover/use-friend-suggestions';
import { relationshipIndexOf, relationshipOf, staysSuggested } from '@/lib/discover/view';
import { translate, type InterfaceCatalogKey } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { announcementToneOf } from '@/lib/view/announcement-tone';
import { useTapGate } from '@/lib/view/tap-gate';
import type { Announcer } from '@/lib/view/use-live-announcer';
import type { ConnectionHandlers } from '@/routes/discover-parts';

const NO_REQUESTS: readonly FriendRequestRecord[] = [];
const NO_PEOPLE: readonly PersonSummary[] = [];
/** La file porte jusqu'à cent personnes (#26118) : la bande en montre les premières, « Voir tout » ouvre le reste. */
export const BAND_CARDS_MAX = 12;
const ignore = (): void => undefined;

type AnnounceKey = Extract<InterfaceCatalogKey, `discover.announce.${string}`>;

/**
 * **LA BANDE DE LA LISTE, CÂBLÉE** (#21316) — les suggestions du jour et le
 * panier des demandes ENVOYÉES, les deux mêmes entrées de cache que la vue
 * Amis : ajouter ici fait apparaître la demande là-bas, et l'inverse.
 *
 * **Qui m'a écrit la première, ou est devenue mon amie, quitte la bande** (iso Android) : les demandes reçues et les
 * cercles se lisent dans le cache que la porte « Amis » tient déjà (`enabled: false`, aucune requête d'ici). Une
 * reconnexion relit les deux, et pas les suggestions (#26647).
 *
 * Chargée à la demande par la liste (`routes/conversations.tsx`), hors du
 * chunk de l'écran. Rien à proposer ⇒ rien ne se peint. L'issue d'un geste se
 * dit dans l'UNIQUE région d'annonce de l'écran hôte (`announce`).
 */
export default function FriendSuggestionsBand({ language, announce }: { readonly language: InterfaceLanguage; readonly announce: Announcer['announce'] }) {
  const session = useStore(sessionStore, (state) => state.session);
  const enabled = apiDeps.source === 'fixtures' || session.status === 'authenticated';
  const viewerId = resolveViewer({ source: apiDeps.source, session }).id ?? null;
  const suggestions = useFriendSuggestions(enabled);
  const sent = useInfiniteQuery({ ...friendRequestsQueryOptions(apiDeps, 'sent'), enabled: enabled && suggestions.length > 0 }, appQueryClient);
  const received = useInfiniteQuery({ ...friendRequestsQueryOptions(apiDeps, 'received'), enabled: false }, appQueryClient);
  const links = useQuery({ ...relationLinksQueryOptions(apiDeps), enabled: false }, appQueryClient);
  const sentRows = useMemo(() => flattenFriendRequests(sent.data), [sent.data]);
  const receivedRows = useMemo(() => flattenFriendRequests(received.data), [received.data]);
  const rows: readonly SuggestionRow[] = useMemo(() => {
    const index = relationshipIndexOf({ viewerId, received: receivedRows, sent: sentRows, accepted: NO_REQUESTS, blocked: NO_PEOPLE });
    const friends = new Set((links.data ?? []).filter((link) => compareRelationLevel(link.effectiveLevel, 'FRIEND') >= 0).map((link) => link.userId));
    return suggestions
      .map((suggestion) => ({ suggestion, relationship: relationshipOf(index, suggestion.id) }))
      .filter(({ suggestion, relationship }) => staysSuggested(relationship) && !friends.has(suggestion.id))
      .slice(0, BAND_CARDS_MAX);
  }, [viewerId, suggestions, sentRows, receivedRows, links.data]);

  const deps = useFriendActionDeps(viewerId);
  const report = useCallback(
    (outcome: FriendActionOutcome, done: AnnounceKey, failed: AnnounceKey) =>
      announce(translate(language, outcome === 'done' ? done : outcome === 'offline' ? 'discover.announce.offline' : failed), announcementToneOf(outcome)),
    [announce, language],
  );
  const admitTap = useTapGate();
  const handlers: ConnectionHandlers = useMemo(
    () => ({
      onAdd: (person) => {
        if (!admitTap()) return;
        void performSendRequest({ person, deps }).then((o) => report(o, 'discover.announce.sent', 'discover.announce.sendFailed'));
      },
      onCancel: (request) => {
        if (!admitTap()) return;
        void performRespondToRequest({ request, action: 'cancel', deps }).then((o) => report(o, 'discover.announce.cancelled', 'discover.announce.cancelFailed'));
      },
      onAccept: ignore,
      onReject: ignore,
    }),
    [admitTap, deps, report],
  );
  const onDismiss = useDismissSuggestion(
    deps,
    useCallback((outcome: FriendActionOutcome) => report(outcome, 'discover.announce.dismissed', 'discover.announce.dismissFailed'), [report]),
  );

  return <FriendSuggestionsStrip language={language} rows={rows} handlers={handlers} onDismiss={onDismiss} />;
}
