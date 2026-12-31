import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';
import type { RelationLevel } from '@meeshy/shared/types/relation';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';

import type { SocketClient, SocketHandler } from '@/lib/net/socket';

import type { BlockedData } from './blocks';
import { friendRequestsQueryKey, type FriendRequestRecord, type FriendRequestsData, type PersonSummary } from './friend-requests';
import { BLOCKED_USERS_QUERY_KEY, FRIEND_SUGGESTIONS_QUERY_KEY, RELATION_LINKS_QUERY_KEY } from './friends-keys';
import { bindOwnRelationGestures } from './own-relation-gestures-live';
import { PUBLIC_PROFILE_QUERY_PREFIX, type PublicProfileView } from './public-profile';
import { relationRaiseGateQueryKey, type RelationLink } from './relations';

/**
 * **CE QUE JE FAIS SUR UN AUTRE APPAREIL SE VOIT ICI** (#19366) — baisser un lien, bloquer, débloquer.
 * La charge est appliquée au cache ; seul ce qu'elle ne porte pas se relit, et seulement s'il est à l'écran.
 */

const AWA = 'u-awa';
const BOB = 'u-bob';
const ME = 'u-me';
const AT = '2026-12-28T10:00:00.000Z';
const HELD_AT = Date.parse('2026-12-28T09:00:00.000Z');

const person = (id: string): PersonSummary => ({ id, username: id.slice(2), displayName: id, avatar: null });
const link = (userId: string, level: RelationLevel): RelationLink => ({
  userId,
  effectiveLevel: level,
  grantedByMe: level,
  since: null,
  progress: { days: 0, gestures: 0 } as unknown as RelationLink['progress'],
  eligibleFor: null,
});
const accepted = (id: string, other: string, targetLevel?: FriendRequestRecord['targetLevel']): FriendRequestRecord => ({
  id,
  senderId: other,
  receiverId: ME,
  status: 'accepted',
  message: null,
  createdAt: AT,
  sender: person(other),
  receiver: person(ME),
  ...(targetLevel === undefined ? {} : { targetLevel }),
});
const profile = (id: string, relation: PublicProfileView['relation'], blockedByViewer = false): PublicProfileView =>
  ({ profile: { id, username: id.slice(2) }, stats: null, relation, isSelf: false, blockedByViewer, relationRequestId: null }) as unknown as PublicProfileView;
const bucket = (...ids: readonly string[]): BlockedData => ({ pages: [{ users: ids.map(person), nextCursor: null }], pageParams: [null] });
const friends = (...requests: readonly FriendRequestRecord[]): FriendRequestsData => ({ pages: [{ requests, nextCursor: null }], pageParams: [null] });

const PROFILE_KEY = [...PUBLIC_PROFILE_QUERY_PREFIX, 'awa'];
const ACCEPTED_KEY = friendRequestsQueryKey('accepted');

function setup(known: readonly string[] = []) {
  const handlers = new Map<string, SocketHandler<unknown>>();
  const socket = {
    on: (event: string, handler: SocketHandler<unknown>) => void handlers.set(event, handler),
    off: (event: string, handler: SocketHandler<unknown>) => void (handlers.get(event) === handler && handlers.delete(event)),
  } as unknown as SocketClient;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const stop = bindOwnRelationGestures({ socket, queryClient, personOf: (id) => (known.includes(id) ? person(id) : null) });
  const reads: string[] = [];
  const show = (key: readonly unknown[]) => {
    const release = new QueryObserver(queryClient, {
      queryKey: key,
      queryFn: () => {
        reads.push(JSON.stringify(key));
        return queryClient.getQueryData(key) ?? null;
      },
    }).subscribe(() => undefined);
    return release;
  };
  const hold = (key: readonly unknown[], data: unknown) => void queryClient.setQueryData(key, data, { updatedAt: HELD_AT });
  const links = () => queryClient.getQueryData<readonly RelationLink[]>(RELATION_LINKS_QUERY_KEY)?.map((one) => [one.userId, one.effectiveLevel, one.grantedByMe]);
  const blocked = () => queryClient.getQueryData<BlockedData>(BLOCKED_USERS_QUERY_KEY)?.pages.flatMap((page) => page.users.map((user) => user.id));
  return { queryClient, handlers, stop, reads, show, hold, links, blocked, fire: (event: string, payload: unknown) => handlers.get(event)?.(payload) };
}

const lowered = (effectiveLevel: string, grantedByMe = effectiveLevel) => ({ userId: AWA, grantedByMe, effectiveLevel, at: AT });
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('relation:level-lowered', () => {
  test('le niveau servi se pose sur mon lien, les autres liens ne bougent pas, rien n’est relu', async () => {
    const t = setup();
    t.hold(RELATION_LINKS_QUERY_KEY, [link(AWA, 'BLOOD'), link(BOB, 'CLOSE')]);
    t.hold(PROFILE_KEY, profile(AWA, 'friend'));
    t.hold(ACCEPTED_KEY, friends(accepted('r1', AWA)));
    [RELATION_LINKS_QUERY_KEY, PROFILE_KEY, ACCEPTED_KEY].forEach(t.show);
    t.fire(SERVER_EVENTS.RELATION_LEVEL_LOWERED, lowered('FRIEND', 'CLOSE'));
    await settled();
    expect(t.links()).toEqual([[AWA, 'FRIEND', 'CLOSE'], [BOB, 'CLOSE', 'CLOSE']]);
    expect(t.reads).toEqual([]);
  });

  test('la fraîcheur du cache reste celle de sa dernière lecture', () => {
    const t = setup();
    t.hold(RELATION_LINKS_QUERY_KEY, [link(AWA, 'CLOSE')]);
    t.fire(SERVER_EVENTS.RELATION_LEVEL_LOWERED, lowered('FRIEND'));
    expect(t.queryClient.getQueryState(RELATION_LINKS_QUERY_KEY)?.dataUpdatedAt).toBe(HELD_AT);
  });

  test('sous Ami, l’ami quitte la liste des amis et la fiche ouverte se relit une fois', async () => {
    const t = setup();
    t.hold(RELATION_LINKS_QUERY_KEY, [link(AWA, 'FRIEND')]);
    t.hold(PROFILE_KEY, profile(AWA, 'friend'));
    t.hold(ACCEPTED_KEY, friends(accepted('r0', AWA, 'ACQUAINTANCE'), accepted('r1', AWA), accepted('r2', BOB)));
    [RELATION_LINKS_QUERY_KEY, PROFILE_KEY, ACCEPTED_KEY].forEach(t.show);
    t.fire(SERVER_EVENTS.RELATION_LEVEL_LOWERED, lowered('ACQUAINTANCE'));
    await settled();
    expect(t.links()).toEqual([[AWA, 'ACQUAINTANCE', 'ACQUAINTANCE']]);
    expect(t.queryClient.getQueryData<FriendRequestsData>(ACCEPTED_KEY)?.pages[0]?.requests.map(({ id }) => id)).toEqual(['r0', 'r2']);
    expect(t.reads).toEqual([JSON.stringify(PROFILE_KEY)]);
  });

  test('sous Connaissance, le lien quitte mes cercles comme dans la liste servie', () => {
    const t = setup();
    t.hold(RELATION_LINKS_QUERY_KEY, [link(AWA, 'ACQUAINTANCE'), link(BOB, 'FRIEND')]);
    t.fire(SERVER_EVENTS.RELATION_LEVEL_LOWERED, lowered('PUBLIC'));
    expect(t.links()).toEqual([[BOB, 'FRIEND', 'FRIEND']]);
  });

  test('la porte de montée de cette personne se relit, puisque la charge ne la porte pas', async () => {
    const t = setup();
    t.hold(RELATION_LINKS_QUERY_KEY, [link(AWA, 'CLOSE')]);
    [AWA, BOB].forEach((id) => t.hold(relationRaiseGateQueryKey(id), { canRaise: true }));
    [AWA, BOB].forEach((id) => t.show(relationRaiseGateQueryKey(id)));
    t.fire(SERVER_EVENTS.RELATION_LEVEL_LOWERED, lowered('FRIEND'));
    await settled();
    expect(t.reads).toEqual([JSON.stringify(relationRaiseGateQueryKey(AWA))]);
  });

  test('l’écho de mon propre geste ne relit rien', async () => {
    const t = setup();
    t.hold(RELATION_LINKS_QUERY_KEY, [link(AWA, 'FRIEND')]);
    t.hold(relationRaiseGateQueryKey(AWA), { canRaise: false });
    t.show(relationRaiseGateQueryKey(AWA));
    t.fire(SERVER_EVENTS.RELATION_LEVEL_LOWERED, lowered('FRIEND'));
    await settled();
    expect(t.reads).toEqual([]);
  });

  test('un niveau inconnu ou une charge illisible ne touche à rien', () => {
    const t = setup();
    t.hold(RELATION_LINKS_QUERY_KEY, [link(AWA, 'CLOSE')]);
    [lowered('SOULMATE'), { userId: AWA }, null, 'x'].forEach((raw) => t.fire(SERVER_EVENTS.RELATION_LEVEL_LOWERED, raw));
    expect(t.links()).toEqual([[AWA, 'CLOSE', 'CLOSE']]);
  });

  test('une lecture partie avant le geste ne rend pas l’ancien niveau', async () => {
    const t = setup();
    t.hold(RELATION_LINKS_QUERY_KEY, [link(AWA, 'CLOSE')]);
    const answers: ((links: readonly RelationLink[]) => void)[] = [];
    const observer = new QueryObserver<readonly RelationLink[]>(t.queryClient, {
      queryKey: RELATION_LINKS_QUERY_KEY,
      queryFn: () => new Promise((resolve) => void answers.push(resolve)),
    });
    observer.subscribe(() => undefined);
    void observer.refetch();
    await settled();
    t.fire(SERVER_EVENTS.RELATION_LEVEL_LOWERED, lowered('FRIEND'));
    await settled();
    answers[0]?.([link(AWA, 'CLOSE')]);
    await settled();
    expect(t.links()).toEqual([[AWA, 'FRIEND', 'FRIEND']]);
    expect(answers).toHaveLength(2);
  });
});

describe('user:blocked-by-me · user:unblocked-by-me', () => {
  const gesture = { userId: AWA, at: AT };

  test('une personne connue entre au panier, sa fiche se dit bloquée, elle quitte cercles et suggestions, sans lecture', async () => {
    const t = setup([AWA]);
    t.hold(BLOCKED_USERS_QUERY_KEY, bucket(BOB));
    t.hold(PROFILE_KEY, profile(AWA, 'friend'));
    t.hold(RELATION_LINKS_QUERY_KEY, [link(AWA, 'FRIEND'), link(BOB, 'FRIEND')]);
    t.hold(FRIEND_SUGGESTIONS_QUERY_KEY, { suggestions: [person(AWA), person(BOB)] });
    [BLOCKED_USERS_QUERY_KEY, PROFILE_KEY, RELATION_LINKS_QUERY_KEY, FRIEND_SUGGESTIONS_QUERY_KEY].forEach(t.show);
    t.fire(SERVER_EVENTS.USER_BLOCKED_BY_ME, gesture);
    await settled();
    expect(t.blocked()).toEqual([AWA, BOB]);
    expect(t.queryClient.getQueryData<PublicProfileView>(PROFILE_KEY)).toMatchObject({ blockedByViewer: true, relation: 'friend' });
    expect(t.links()).toEqual([[BOB, 'FRIEND', 'FRIEND']]);
    expect(t.queryClient.getQueryData<{ suggestions: readonly PersonSummary[] }>(FRIEND_SUGGESTIONS_QUERY_KEY)?.suggestions.map(({ id }) => id)).toEqual([BOB]);
    expect(t.reads).toEqual([]);
  });

  test('une personne inconnue fait relire le seul panier des bloqués', async () => {
    const t = setup();
    t.hold(BLOCKED_USERS_QUERY_KEY, bucket(BOB));
    t.hold(ACCEPTED_KEY, friends());
    [BLOCKED_USERS_QUERY_KEY, ACCEPTED_KEY].forEach(t.show);
    t.fire(SERVER_EVENTS.USER_BLOCKED_BY_ME, gesture);
    await settled();
    expect(t.reads).toEqual([JSON.stringify(BLOCKED_USERS_QUERY_KEY)]);
  });

  test('un panier jamais lu ne s’invente pas une liste d’une ligne', () => {
    const t = setup([AWA]);
    t.fire(SERVER_EVENTS.USER_BLOCKED_BY_ME, gesture);
    expect(t.blocked()).toBeUndefined();
  });

  test('l’écho de mon propre blocage ne relit rien', async () => {
    const t = setup();
    t.hold(BLOCKED_USERS_QUERY_KEY, bucket(AWA, BOB));
    t.show(BLOCKED_USERS_QUERY_KEY);
    t.fire(SERVER_EVENTS.USER_BLOCKED_BY_ME, gesture);
    await settled();
    expect(t.blocked()).toEqual([AWA, BOB]);
    expect(t.reads).toEqual([]);
  });

  test('débloquée ailleurs, la personne quitte le panier sans lecture ; seuls les cercles, que la charge ne dit pas, se relisent', async () => {
    const t = setup();
    t.hold(BLOCKED_USERS_QUERY_KEY, bucket(AWA, BOB));
    t.hold(PROFILE_KEY, profile(AWA, 'friend', true));
    t.hold(RELATION_LINKS_QUERY_KEY, [link(BOB, 'FRIEND')]);
    [BLOCKED_USERS_QUERY_KEY, PROFILE_KEY, RELATION_LINKS_QUERY_KEY].forEach(t.show);
    t.fire(SERVER_EVENTS.USER_UNBLOCKED_BY_ME, gesture);
    await settled();
    expect(t.blocked()).toEqual([BOB]);
    expect(t.queryClient.getQueryData<PublicProfileView>(PROFILE_KEY)?.blockedByViewer).toBe(false);
    expect(t.reads).toEqual([JSON.stringify(RELATION_LINKS_QUERY_KEY)]);
  });

  test('défaire la liaison retire les trois écoutes', () => {
    const t = setup();
    expect([...t.handlers.keys()].sort()).toEqual(['relation:level-lowered', 'user:blocked-by-me', 'user:unblocked-by-me']);
    t.stop();
    expect(t.handlers.size).toBe(0);
  });
});
