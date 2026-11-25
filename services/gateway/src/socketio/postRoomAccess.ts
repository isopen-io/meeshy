/**
 * #7416 — la salle d'une publication se réévalue quand l'accès change.
 *
 * `post:join` juge l'audience à l'ENTRÉE (`resolveConsumptionTarget`). Sans
 * ce module, un lecteur admis restait dans `post:<id>` après que la
 * publication est passée en `PRIVATE` ou en `ONLY` sans lui, ou que son lien
 * avec l'auteur s'est rompu : commentaires, aimés et `post:updated` lui
 * arrivaient jusqu'à la fin de son socket.
 *
 * Le lecteur d'un socket est lu dans SA room personnelle (`user:<id>`), que
 * `AuthHandler` pose à l'authentification ; un socket qui n'en porte aucune
 * sort (fail-closed). Le verdict est celui de l'entrée, la même fonction.
 * `fetchSockets` traverse l'adaptateur : les sockets des autres nœuds sortent
 * aussi. Rien ici ne lève — le geste qui a changé l'accès est déjà écrit.
 */
import { ROOMS } from '@meeshy/shared/types/socketio-events';

import { resolveConsumptionTarget, type PostAclPrisma } from '../services/posts/postVisibility.js';

type RoomSocket = { readonly rooms: ReadonlySet<string>; leave(room: string): unknown };

export type PostRoomIo = { in(room: string): { fetchSockets(): Promise<readonly RoomSocket[]> } };

export type PostRoomAccessDeps = {
  readonly io: PostRoomIo | null | undefined;
  readonly prisma: PostAclPrisma;
  readonly report: (error: unknown) => void;
};

const USER_ROOM_PREFIX = ROOMS.user('');
const POST_ROOM_PREFIX = ROOMS.post('');

const readerOf = (socket: RoomSocket): string | null => {
  const personal = [...socket.rooms].find((room) => room.startsWith(USER_ROOM_PREFIX));
  return personal ? personal.slice(USER_ROOM_PREFIX.length) : null;
};

const postIdsOf = (socket: RoomSocket): string[] =>
  [...socket.rooms].filter((room) => room.startsWith(POST_ROOM_PREFIX)).map((room) => room.slice(POST_ROOM_PREFIX.length));

const mayStay = async (prisma: PostAclPrisma, postId: string, readerId: string | null): Promise<boolean> =>
  readerId !== null && (await resolveConsumptionTarget(prisma, postId, readerId)) !== null;

const guarded = async (deps: PostRoomAccessDeps, run: (io: PostRoomIo) => Promise<void>): Promise<void> => {
  if (!deps.io) return;
  try {
    await run(deps.io);
  } catch (error: unknown) {
    deps.report(error);
  }
};

/** La visibilité de `postId` vient de changer : ceux de sa salle qui n'y ont plus droit en sortent. */
export function evictPostRoomReadersWithoutAccess(deps: PostRoomAccessDeps, postId: string): Promise<void> {
  return guarded(deps, async (io) => {
    const room = ROOMS.post(postId);
    const sockets = await io.in(room).fetchSockets();
    const readers = [...new Set(sockets.map(readerOf))];
    const verdicts = new Map(await Promise.all(readers.map(async (reader) => [reader, await mayStay(deps.prisma, postId, reader)] as const)));
    await Promise.all(sockets.filter((socket) => verdicts.get(readerOf(socket)) !== true).map((socket) => socket.leave(room)));
  });
}

/** Un lien de ces lecteurs vient de changer : chacun sort des salles de publication qu'il a perdues. */
export function evictReadersFromPostRoomsTheyLost(deps: PostRoomAccessDeps, readerIds: readonly string[]): Promise<void> {
  return guarded(deps, async (io) => {
    await Promise.all([...new Set(readerIds)].map(async (readerId) => {
      const sockets = await io.in(ROOMS.user(readerId)).fetchSockets();
      const postIds = [...new Set(sockets.flatMap(postIdsOf))];
      const lost = (await Promise.all(postIds.map(async (postId) => ((await mayStay(deps.prisma, postId, readerId)) ? null : postId))))
        .filter((postId): postId is string => postId !== null);
      await Promise.all(lost.flatMap((postId) => sockets
        .filter((socket) => socket.rooms.has(ROOMS.post(postId)))
        .map((socket) => socket.leave(ROOMS.post(postId)))));
    }));
  });
}
