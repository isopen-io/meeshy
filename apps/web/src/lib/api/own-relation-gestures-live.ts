import { RELATION_LEVELS, type RelationLevel } from '@meeshy/shared/types/relation';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';
import type { QueryClient, QueryKey } from '@tanstack/react-query';

import type { SocketClient } from '@/lib/net/socket';
import { knownPeople } from '@/lib/people/known-people-instance';

import type { BlockedData } from './blocks';
import { patchProfileBlocked, profileKeysFor, withBlockedFirst, withoutBlocked } from './friend-actions';
import { friendRequestsQueryKey, type FriendRequestRecord, type FriendRequestsData, type PersonSummary } from './friend-requests';
import type { FriendSuggestionsResponse } from './friend-suggestions';
import { BLOCKED_USERS_QUERY_KEY, FRIEND_SUGGESTIONS_QUERY_KEY, RELATION_LINKS_QUERY_KEY } from './friends-keys';
import type { PublicProfileView } from './public-profile';
import { relationRaiseGateQueryKey, type RelationLink } from './relations';

/**
 * **MES GESTES DE RELATION FAITS SUR UN AUTRE APPAREIL** (#19366) — un lien baissé, une personne bloquée ou débloquée,
 * annoncés à ma seule room. La charge est RECOPIÉE dans les caches que les écrans lisent déjà ; ce qu'elle ne porte pas
 * (porte de montée, `relation` d'une fiche qui cesse d'être celle d'un ami, cercle rendu par un déblocage) est marqué
 * périmé, donc relu seulement si l'écran le montre. L'écho de mon propre geste trouve le cache déjà écrit : rien ne part.
 */
export type OwnRelationGesturesParams = {
  readonly socket: SocketClient;
  readonly queryClient: QueryClient;
  /** L'identité d'une personne déjà connue de l'onglet, ou `null`. */
  readonly personOf: (userId: string) => PersonSummary | null;
};

type Lowered = { readonly userId: string; readonly grantedByMe: RelationLevel; readonly effectiveLevel: RelationLevel };

const rankOf = (level: RelationLevel): number => RELATION_LEVELS.indexOf(level);
const isLevel = (raw: unknown): raw is RelationLevel => RELATION_LEVELS.some((level) => level === raw);

const recordOf = (raw: unknown): Readonly<Record<string, unknown>> =>
  typeof raw === 'object' && raw !== null ? (raw as Readonly<Record<string, unknown>>) : {};

const userIdOf = (raw: unknown): string | null => {
  const { userId } = recordOf(raw);
  return typeof userId === 'string' && userId !== '' ? userId : null;
};

const loweredOf = (raw: unknown): Lowered | null => {
  const userId = userIdOf(raw);
  const { grantedByMe, effectiveLevel } = recordOf(raw);
  return userId === null || !isLevel(grantedByMe) || !isLevel(effectiveLevel) ? null : { userId, grantedByMe, effectiveLevel };
};

/**
 * Corrige une entrée tenue SANS la rajeunir : elle garde l'heure de sa dernière lecture et son éventuelle péremption.
 * Une lecture déjà en vol est partie avant le geste, elle repart ; une entrée jamais lue ne s'invente pas.
 */
function patchHeld<T>(queryClient: QueryClient, queryKey: QueryKey, next: (held: T) => T): void {
  const state = queryClient.getQueryState<T>(queryKey);
  if (state?.data === undefined) return;
  const { data, dataUpdatedAt, isInvalidated, fetchStatus } = state;
  const patched = next(data);
  if (patched !== data) queryClient.setQueryData<T>(queryKey, patched, { updatedAt: dataUpdatedAt });
  if (isInvalidated) void queryClient.invalidateQueries({ queryKey, exact: true, refetchType: 'none' });
  if (fetchStatus === 'fetching') void queryClient.refetchQueries({ queryKey, exact: true });
}

const without = <T>(rows: readonly T[], leaves: (row: T) => boolean): readonly T[] => (rows.some(leaves) ? rows.filter((row) => !leaves(row)) : rows);

const dropLink = (queryClient: QueryClient, userId: string): void =>
  patchHeld<readonly RelationLink[]>(queryClient, RELATION_LINKS_QUERY_KEY, (links) => without(links, (link) => link.userId === userId));

/** Une demande acceptée au-dessus du nouveau niveau n'existe plus au serveur (`retirerDemandesAuDessus`). */
const outlived = (row: FriendRequestRecord, { userId, effectiveLevel }: Lowered): boolean =>
  (row.senderId === userId || row.receiverId === userId) && rankOf(row.targetLevel ?? 'FRIEND') > rankOf(effectiveLevel);

function leaveFriends(queryClient: QueryClient, lowered: Lowered): void {
  patchHeld<FriendRequestsData>(queryClient, friendRequestsQueryKey('accepted'), (data) =>
    data.pages.some((page) => page.requests.some((row) => outlived(row, lowered)))
      ? { ...data, pages: data.pages.map((page) => ({ ...page, requests: without(page.requests, (row) => outlived(row, lowered)) })) }
      : data,
  );
  profileKeysFor(queryClient, lowered.userId)
    .filter((key) => queryClient.getQueryData<PublicProfileView>(key)?.relation === 'friend')
    .forEach((queryKey) => void queryClient.invalidateQueries({ queryKey, exact: true }));
}

function applyLowered(queryClient: QueryClient, raw: unknown): void {
  const lowered = loweredOf(raw);
  if (lowered === null) return;
  const { userId, grantedByMe, effectiveLevel } = lowered;
  const held = queryClient.getQueryData<readonly RelationLink[]>(RELATION_LINKS_QUERY_KEY)?.find((link) => link.userId === userId);
  const alreadyApplied = held?.effectiveLevel === effectiveLevel && held.grantedByMe === grantedByMe;
  /* « Mes cercles » ne sert que les liens d'au moins Connaissance. */
  if (rankOf(effectiveLevel) < rankOf('ACQUAINTANCE')) dropLink(queryClient, userId);
  else
    patchHeld<readonly RelationLink[]>(queryClient, RELATION_LINKS_QUERY_KEY, (links) =>
      alreadyApplied || held === undefined ? links : links.map((link) => (link.userId === userId ? { ...link, effectiveLevel, grantedByMe } : link)),
    );
  if (!alreadyApplied) void queryClient.invalidateQueries({ queryKey: relationRaiseGateQueryKey(userId), exact: true });
  if (rankOf(effectiveLevel) < rankOf('FRIEND')) leaveFriends(queryClient, lowered);
}

function applyBlocked({ queryClient, personOf }: OwnRelationGesturesParams, raw: unknown): void {
  const userId = userIdOf(raw);
  if (userId === null) return;
  patchProfileBlocked(queryClient, userId, true);
  dropLink(queryClient, userId);
  patchHeld<FriendSuggestionsResponse>(queryClient, FRIEND_SUGGESTIONS_QUERY_KEY, (data) => {
    const suggestions = data.suggestions.filter(({ id }) => id !== userId);
    return suggestions.length === data.suggestions.length ? data : { ...data, suggestions };
  });
  const held = queryClient.getQueryData<BlockedData>(BLOCKED_USERS_QUERY_KEY);
  const alreadyThere = held?.pages.some((page) => page.users.some(({ id }) => id === userId)) === true;
  const person = personOf(userId);
  if (!alreadyThere && person === null) return void queryClient.invalidateQueries({ queryKey: BLOCKED_USERS_QUERY_KEY, exact: true });
  patchHeld<BlockedData>(queryClient, BLOCKED_USERS_QUERY_KEY, (data) => (alreadyThere || person === null ? data : withBlockedFirst(data, person)));
}

function applyUnblocked({ queryClient }: OwnRelationGesturesParams, raw: unknown): void {
  const userId = userIdOf(raw);
  if (userId === null) return;
  patchProfileBlocked(queryClient, userId, false);
  patchHeld<BlockedData>(queryClient, BLOCKED_USERS_QUERY_KEY, (data) => withoutBlocked(data, userId) ?? data);
  const held = queryClient.getQueryData<readonly RelationLink[]>(RELATION_LINKS_QUERY_KEY);
  if (held?.some((link) => link.userId === userId) !== true) void queryClient.invalidateQueries({ queryKey: RELATION_LINKS_QUERY_KEY, exact: true });
}

export function bindOwnRelationGestures(params: OwnRelationGesturesParams): () => void {
  const { socket, queryClient } = params;
  const onLowered = (raw: unknown): void => applyLowered(queryClient, raw);
  const onBlocked = (raw: unknown): void => applyBlocked(params, raw);
  const onUnblocked = (raw: unknown): void => applyUnblocked(params, raw);
  socket.on<unknown>(SERVER_EVENTS.RELATION_LEVEL_LOWERED, onLowered);
  socket.on<unknown>(SERVER_EVENTS.USER_BLOCKED_BY_ME, onBlocked);
  socket.on<unknown>(SERVER_EVENTS.USER_UNBLOCKED_BY_ME, onUnblocked);
  return () => {
    socket.off<unknown>(SERVER_EVENTS.RELATION_LEVEL_LOWERED, onLowered);
    socket.off<unknown>(SERVER_EVENTS.USER_BLOCKED_BY_ME, onBlocked);
    socket.off<unknown>(SERVER_EVENTS.USER_UNBLOCKED_BY_ME, onUnblocked);
  };
}

/** Le câblage de l'application : les personnes déjà connues de l'onglet. */
export function bindWebOwnRelationGestures(params: Pick<OwnRelationGesturesParams, 'socket' | 'queryClient'>): () => void {
  const personOf = (userId: string): PersonSummary | null => {
    const known = knownPeople.person(userId);
    if (known === null || known.username === null) return null;
    const { id, username, displayName, avatar, ring } = known;
    return { id, username, displayName, avatar, ...(ring === null ? {} : { ring }) };
  };
  return bindOwnRelationGestures({ ...params, personOf });
}
