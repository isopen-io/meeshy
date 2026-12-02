import type { QueryClient } from '@tanstack/react-query';

import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';
import { shouldApplyGameState } from '@meeshy/shared/types/game-sync-order';

import type { SocketClient } from '../net/socket';

import type { EngagementWithGame } from './engagement';
import { readGameBlock } from './game';
import { groupChallengeWeekQueryKey } from './game-group-challenge';
import { ENGAGEMENT_PROGRESS_QUERY_KEY, servedGameRevision } from './game-state-order';

/**
 * `game:updated` (#10900) — une frappe, un gain, une reprise, un prestige ou une dépense faits ailleurs (un autre appareil,
 * la passerelle) mettent l'état du jeu à jour sans attendre. L'événement porte le bloc `game` servi et sa révision : un
 * état plus ancien que celui en cache est ignoré ; un bloc illisible ou absent (`null`) fait relire la progression.
 * Le reste de la charge (solde, compteurs) se relit derrière, en silence.
 */
export function applyGameUpdated(queryClient: QueryClient, payload: unknown): void {
  const revision = servedGameRevision(payload);
  if (revision === undefined) return;
  const current = queryClient.getQueryData<EngagementWithGame>(ENGAGEMENT_PROGRESS_QUERY_KEY);
  if (current !== undefined && !shouldApplyGameState(revision, current.gameRevision)) return;
  const game = typeof payload === 'object' && payload !== null ? readGameBlock(Reflect.get(payload, 'game')) : null;
  if (current !== undefined && game !== null) {
    queryClient.setQueryData<EngagementWithGame>(ENGAGEMENT_PROGRESS_QUERY_KEY, { ...current, game, gameRevision: revision });
  }
  void queryClient.invalidateQueries({ queryKey: ENGAGEMENT_PROGRESS_QUERY_KEY });
}

/**
 * `game:missions-updated` (#16425) — un acte du Rêve a avancé ou s'est terminé, ou l'Offrande s'est ouverte : la
 * progression se relit. Invalidation pure ; le cache reste peint jusqu'à la relecture (#17367 lit l'avancée qui en sort).
 */
export function applyGameMissionsUpdated(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: ENGAGEMENT_PROGRESS_QUERY_KEY });
}

/**
 * `group-challenge:progressed` (#21222) — un membre a fait avancer le défi de groupe de la semaine dans une
 * conversation : sa semaine se relit. Invalidation pure (ni nom ni part sur le fil) ; seule une fiche OUVERTE relance
 * la route, qui sert ma part. Une charge sans conversation lisible ne fait rien relire.
 */
export function applyGroupChallengeProgressed(queryClient: QueryClient, payload: unknown): void {
  const conversationId = typeof payload === 'object' && payload !== null ? Reflect.get(payload, 'conversationId') : undefined;
  if (typeof conversationId !== 'string' || conversationId.length === 0) return;
  void queryClient.invalidateQueries({ queryKey: groupChallengeWeekQueryKey(conversationId), exact: true });
}

export function bindGameStateSync(params: { readonly socket: SocketClient; readonly queryClient: QueryClient }): () => void {
  const { socket, queryClient } = params;
  const onUpdated = (payload: unknown): void => applyGameUpdated(queryClient, payload);
  const onMissions = (): void => applyGameMissionsUpdated(queryClient);
  const onGroupChallenge = (payload: unknown): void => applyGroupChallengeProgressed(queryClient, payload);
  socket.on(SERVER_EVENTS.GAME_UPDATED, onUpdated);
  socket.on(SERVER_EVENTS.GAME_MISSIONS_UPDATED, onMissions);
  socket.on(SERVER_EVENTS.GROUP_CHALLENGE_PROGRESSED, onGroupChallenge);
  return () => {
    socket.off(SERVER_EVENTS.GAME_UPDATED, onUpdated);
    socket.off(SERVER_EVENTS.GAME_MISSIONS_UPDATED, onMissions);
    socket.off(SERVER_EVENTS.GROUP_CHALLENGE_PROGRESSED, onGroupChallenge);
  };
}
