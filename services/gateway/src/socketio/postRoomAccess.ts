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
import { isValidObjectId } from '@meeshy/shared/utils/object-id';

import { resolveConsumptionTarget, type PostAclPrisma } from '../services/posts/postVisibility.js';
import { NOT_DELETED } from '../services/posts/softDelete.js';
import { enhancedLogger } from '../utils/logger-enhanced.js';

const logger = enhancedLogger.child({ module: 'PostRoomAccess' });

type RoomSocket = { readonly rooms: ReadonlySet<string>; leave(room: string): unknown };

export type PostRoomIo = {
  in(room: string | string[]): { fetchSockets(): Promise<readonly RoomSocket[]> };
  /** Les salles occupées sur CE nœud : chaque nœud balaie les siennes. */
  readonly sockets?: { readonly adapter: { readonly rooms: ReadonlyMap<string, unknown> } };
};

export type PostRoomAccessDeps = {
  readonly io: PostRoomIo | null | undefined;
  readonly prisma: PostAclPrisma;
  readonly report: (error: unknown) => void;
};

/**
 * Une édition qui peut fermer l'accès : l'audience, ou ce qui porte une référence
 * (le texte, le canevas, les références déclarées) — un nommé hors audience n'entre
 * que par elle (`includeReferenced`).
 */
function editTouchesPostAccess(update: {
  readonly visibility?: unknown;
  readonly visibilityUserIds?: unknown;
  readonly content?: unknown;
  readonly storyEffects?: unknown;
  readonly mentions?: unknown;
}): boolean {
  return [update.visibility, update.visibilityUserIds, update.content, update.storyEffects, update.mentions].some((field) => field !== undefined);
}

const reportUnjudged = (error: unknown): void => logger.warn('post rooms not re-evaluated', { error });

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

/**
 * Les salles que l'audience de `postId` gouverne : la sienne, et celles des
 * republications SIMPLES qui l'ont pour racine (#9584), où son lecteur est
 * entré en même temps — `resolveConsumptionTarget(R)` rejuge la racine. Seules
 * les salles qu'un socket de la salle de l'original a rejointes sont lues.
 */
async function roomsGovernedBy(deps: PostRoomAccessDeps, postId: string, sockets: readonly RoomSocket[]): Promise<string[]> {
  const joined = [...new Set(sockets.flatMap(postIdsOf))].filter((id) => id !== postId && isValidObjectId(id));
  if (joined.length === 0) return [postId];
  const reposts = await deps.prisma.post.findMany({
    where: { id: { in: joined }, OR: [{ repostOfId: postId }, { originalRepostOfId: postId }] },
    select: { id: true },
  });
  return [postId, ...reposts.map((repost) => repost.id)];
}

/** La visibilité ou les références de `postId` viennent de changer : ceux de ses salles qui n'y ont plus droit en sortent. */
export function evictPostRoomReadersWithoutAccess(deps: PostRoomAccessDeps, postId: string): Promise<void> {
  return guarded(deps, async (io) => {
    const sockets = await io.in(ROOMS.post(postId)).fetchSockets();
    const governed = await roomsGovernedBy(deps, postId, sockets);
    await Promise.all(governed.map(async (governedId) => {
      const room = ROOMS.post(governedId);
      const inRoom = sockets.filter((socket) => socket.rooms.has(room));
      const readers = [...new Set(inRoom.map(readerOf))];
      const verdicts = new Map(await Promise.all(readers.map(async (reader) => [reader, await mayStay(deps.prisma, governedId, reader)] as const)));
      await Promise.all(inRoom.filter((socket) => verdicts.get(readerOf(socket)) !== true).map((socket) => socket.leave(room)));
    }));
  });
}

/** Une édition vient d'être écrite : si elle peut fermer l'accès, les salles se rejugent, détachées. */
export function reevaluatePostRoomsAfterEdit(deps: PostRoomAccessDeps, postId: string, update: Parameters<typeof editTouchesPostAccess>[0]): void {
  if (!editTouchesPostAccess(update)) return;
  evictPostRoomReadersWithoutAccess(deps, postId).catch(deps.report);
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

/** Une requête à l'adaptateur porte au plus ce nombre de salles. */
const ROOMS_PER_FETCH = 500;

async function socketsInAnyOf(io: PostRoomIo, rooms: readonly string[]): Promise<readonly RoomSocket[]> {
  const chunks = Array.from({ length: Math.ceil(rooms.length / ROOMS_PER_FETCH) }, (_, i) => rooms.slice(i * ROOMS_PER_FETCH, (i + 1) * ROOMS_PER_FETCH));
  return (await Promise.all(chunks.map((chunk) => io.in(chunk).fetchSockets()))).flat();
}

/**
 * #20576 — une appartenance à `conversationId` vient de finir. Un tête-à-tête ouvrait
 * les publications Amis et Sauf dans les DEUX sens (`includeDirectContacts`) : chacun
 * des deux se rejuge, pas seulement celui qui part. Un groupe n'ouvre rien.
 * La lecture ne filtre pas sur la participation vivante : la personne PARTIE est la
 * première à faire sortir (`DELIBERATELY_WIDE`).
 */
export function evictFormerDirectContacts(deps: PostRoomAccessDeps, conversationId: string): Promise<void> {
  return guarded(deps, async () => {
    const pair = await deps.prisma.participant.findMany({
      where: { conversationId, conversation: { type: 'direct' } },
      select: { userId: true },
    });
    await evictReadersFromPostRoomsTheyLost(deps, pair.flatMap(({ userId }) => (userId ? [userId] : [])));
  });
}

/**
 * #20576 — `userId` n'est plus membre d'une communauté : il perd les publications
 * Communauté des autres, et les autres perdent les SIENNES.
 */
export function evictFormerCommunityMember(deps: PostRoomAccessDeps, userId: string): Promise<void> {
  return guarded(deps, async (io) => {
    await evictReadersFromPostRoomsTheyLost(deps, [userId]);
    const posts = await deps.prisma.post.findMany({ where: { authorId: userId, visibility: 'COMMUNITY', deletedAt: NOT_DELETED }, select: { id: true } });
    const theirs = new Set(posts.map((post) => post.id));
    const occupied = new Set((await socketsInAnyOf(io, [...theirs].map((id) => ROOMS.post(id)))).flatMap(postIdsOf).filter((id) => theirs.has(id)));
    for (const postId of occupied) await evictPostRoomReadersWithoutAccess(deps, postId);
  });
}

/** #20576 — une communauté entière disparaît : seuls ses membres qui sont DANS une salle de publication se rejugent. */
export function evictFormerCommunity(deps: PostRoomAccessDeps, memberIds: readonly string[]): Promise<void> {
  return guarded(deps, async (io) => {
    const sockets = await socketsInAnyOf(io, memberIds.map((id) => ROOMS.user(id)));
    const reading = sockets.filter((socket) => postIdsOf(socket).length > 0).flatMap((socket) => readerOf(socket) ?? []);
    await evictReadersFromPostRoomsTheyLost(deps, reading);
  });
}

/**
 * #20576 — l'échéance n'a pas d'événement : ni celle d'une publication éphémère, ni les
 * 24 h qu'une référence garde après elle. Le balayage rejuge les salles OCCUPÉES de ce
 * nœud dont la publication a expiré ; un nommé encore dans sa fenêtre y reste.
 */
export function evictReadersOfExpiredPosts(deps: PostRoomAccessDeps, now: Date): Promise<void> {
  return guarded(deps, async (io) => {
    const occupied = [...(io.sockets?.adapter.rooms.keys() ?? [])]
      .filter((room) => room.startsWith(POST_ROOM_PREFIX))
      .map((room) => room.slice(POST_ROOM_PREFIX.length))
      .filter((id) => isValidObjectId(id));
    if (occupied.length === 0) return;
    const expired = await deps.prisma.post.findMany({ where: { id: { in: occupied }, expiresAt: { not: null, lte: now } }, select: { id: true } });
    for (const { id } of expired) await evictPostRoomReadersWithoutAccess(deps, id);
  });
}

let accessProvider: (() => Omit<PostRoomAccessDeps, 'report'> | undefined) | undefined;

/**
 * Les écrivains de lien qui n'ont ni Fastify ni serveur Socket.IO en main (la
 * Connaissance automatique : rattrapage, âge déclaré, préférence) passent par
 * cet accesseur, que `MeeshySocketIOHandler` pose une fois monté. Absent
 * (tests, scripts, démarrage) ⇒ rien à réévaluer.
 */
export function setPostRoomAccessProvider(provider: (() => Omit<PostRoomAccessDeps, 'report'> | undefined) | undefined): void {
  accessProvider = provider;
}

/**
 * Une réévaluation par l'accesseur du processus, DÉTACHÉE : le geste qui a fermé
 * l'accès est écrit, rien de ce qui suit ne le retarde ni ne le fait échouer.
 */
export function rejudgePostRoomsInProcess(run: (deps: PostRoomAccessDeps) => Promise<void>): void {
  const access = accessProvider?.();
  if (access) run({ ...access, report: reportUnjudged }).catch(reportUnjudged);
}

/** `evictReadersFromPostRoomsTheyLost` par l'accesseur du processus. */
export function evictReadersFromPostRoomsTheyLostInProcess(readerIds: readonly string[], report: (error: unknown) => void): Promise<void> {
  const access = accessProvider?.();
  return access ? evictReadersFromPostRoomsTheyLost({ ...access, report }, readerIds) : Promise.resolve();
}
