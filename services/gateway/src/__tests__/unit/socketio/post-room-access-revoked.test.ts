/**
 * #7416 — un lecteur qui perd l'accès à une publication sort de sa salle.
 *
 * `post:join` est gardé à l'ENTRÉE ; sans réévaluation, un lecteur admis
 * continuait de recevoir commentaires, aimés et `post:updated` après que la
 * publication est passée en `PRIVATE` ou en `ONLY` sans lui, jusqu'à la fin de
 * son socket. Ces témoins passent par l'adaptateur (`fetchSockets`), pas par
 * la mémoire d'un seul nœud.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import { ROOMS } from '@meeshy/shared/types/socketio-events';

import {
  evictPostRoomReadersWithoutAccess,
  evictReadersFromPostRoomsTheyLost,
  type PostRoomAccessDeps,
} from '../../../socketio/postRoomAccess';
import { noBlockUserDelegate } from '../../helpers/separation-double';

const AUTHOR = '507f1f77bcf86cd799439011';
const READER = '507f1f77bcf86cd799439012';
const CHOSEN = '507f1f77bcf86cd799439013';
const POST = '507f1f77bcf86cd799439021';
const OTHER_POST = '507f1f77bcf86cd799439022';
const REPOST = '507f1f77bcf86cd799439023';

type Visibility = 'PUBLIC' | 'PRIVATE' | 'ONLY' | 'FRIENDS';

type FakeSocket = { readonly rooms: Set<string>; readonly leave: jest.Mock };

function socketOf(userId: string | null, posts: readonly string[]): FakeSocket {
  const rooms = new Set<string>([...(userId ? [ROOMS.user(userId)] : []), ...posts.map((id) => ROOMS.post(id))]);
  const leave = jest.fn((room: unknown) => {
    rooms.delete(room as string);
  });
  return { rooms, leave: leave as unknown as jest.Mock };
}

function postRecord(id: string, visibility: Visibility, chosen: readonly string[] = [], repostOf: string | null = null) {
  return {
    id,
    authorId: AUTHOR,
    visibility,
    visibilityUserIds: [...chosen],
    expiresAt: null,
    communityId: null,
    type: 'POST',
    isQuote: false,
    repostOfId: repostOf,
    originalRepostOfId: repostOf,
    commentsDisabled: false,
    deletedAt: null,
  };
}

function harness(options: {
  readonly posts: Record<string, ReturnType<typeof postRecord>>;
  readonly sockets: readonly FakeSocket[];
  readonly fetchFails?: boolean;
}): { readonly deps: PostRoomAccessDeps; readonly report: jest.Mock } {
  const report = jest.fn();
  const findFirst = jest.fn(async (args: unknown) => {
    const id = (args as { where: { id: string } }).where.id;
    return options.posts[id] ?? null;
  });
  const findMany = jest.fn(async (args: unknown) => {
    const where = (args as { where: { id: { in: string[] }; OR: Array<{ repostOfId?: string; originalRepostOfId?: string }> } }).where;
    return Object.values(options.posts)
      .filter((post) => where.id.in.includes(post.id))
      .filter((post) => where.OR.some((clause) => clause.repostOfId === post.repostOfId || clause.originalRepostOfId === post.originalRepostOfId))
      .map((post) => ({ id: post.id }));
  });
  const io = {
    in: (room: string) => ({
      fetchSockets: async () => {
        if (options.fetchFails) throw new Error('adapter timeout');
        return options.sockets.filter((socket) => socket.rooms.has(room));
      },
    }),
  };
  /* La porte de consommation lit le blocage (#20717) et FERME sur l'échec : sans
     délégué, ce harnais ferait sortir TOUT LE MONDE de la salle, y compris les
     lecteurs choisis — un vert pour la mauvaise raison sur le témoin négatif, un
     rouge sur le positif. Ce monde-ci ne porte aucun blocage. */
  const prisma = { post: { findFirst, findMany }, user: noBlockUserDelegate() } as unknown as PostRoomAccessDeps['prisma'];
  return { deps: { io, prisma, report: report as unknown as (error: unknown) => void }, report: report as unknown as jest.Mock };
}

describe('evictPostRoomReadersWithoutAccess — la publication change de visibilité', () => {
  it('fait sortir de la salle le lecteur qui n’y a plus droit, et garde l’auteur', async () => {
    const reader = socketOf(READER, [POST]);
    const author = socketOf(AUTHOR, [POST]);
    const { deps } = harness({ posts: { [POST]: postRecord(POST, 'PRIVATE') }, sockets: [reader, author] });

    await evictPostRoomReadersWithoutAccess(deps, POST);

    expect(reader.leave).toHaveBeenCalledWith(ROOMS.post(POST));
    expect(author.leave).not.toHaveBeenCalled();
  });

  it('en ONLY, garde les choisis et fait sortir les autres', async () => {
    const reader = socketOf(READER, [POST]);
    const chosen = socketOf(CHOSEN, [POST]);
    const { deps } = harness({ posts: { [POST]: postRecord(POST, 'ONLY', [CHOSEN]) }, sockets: [reader, chosen] });

    await evictPostRoomReadersWithoutAccess(deps, POST);

    expect(reader.leave).toHaveBeenCalledWith(ROOMS.post(POST));
    expect(chosen.leave).not.toHaveBeenCalled();
  });

  it('ne touche personne quand la publication reste ouverte', async () => {
    const reader = socketOf(READER, [POST]);
    const { deps } = harness({ posts: { [POST]: postRecord(POST, 'PUBLIC') }, sockets: [reader] });

    await evictPostRoomReadersWithoutAccess(deps, POST);

    expect(reader.leave).not.toHaveBeenCalled();
  });

  it('fait sortir un socket dont on ne sait pas qui le tient (fail-closed)', async () => {
    const unknown = socketOf(null, [POST]);
    const { deps } = harness({ posts: { [POST]: postRecord(POST, 'PUBLIC') }, sockets: [unknown] });

    await evictPostRoomReadersWithoutAccess(deps, POST);

    expect(unknown.leave).toHaveBeenCalledWith(ROOMS.post(POST));
  });

  it('ne lève jamais : une panne de l’adaptateur se rapporte', async () => {
    const { deps, report } = harness({ posts: {}, sockets: [], fetchFails: true });

    await expect(evictPostRoomReadersWithoutAccess(deps, POST)).resolves.toBeUndefined();
    expect(report).toHaveBeenCalled();
  });

  it('l’original passe en PRIVATE : le lecteur de sa republication simple sort aussi de la salle de la republication', async () => {
    const reader = socketOf(READER, [POST, REPOST]);
    const { deps } = harness({
      posts: { [POST]: postRecord(POST, 'PRIVATE'), [REPOST]: { ...postRecord(REPOST, 'PUBLIC', [], POST), authorId: CHOSEN } },
      sockets: [reader],
    });

    await evictPostRoomReadersWithoutAccess(deps, POST);

    expect(reader.leave).toHaveBeenCalledWith(ROOMS.post(POST));
    expect(reader.leave).toHaveBeenCalledWith(ROOMS.post(REPOST));
  });

  it('ne touche pas la salle d’une autre publication que le lecteur a rejointe, sans lien avec l’original', async () => {
    const reader = socketOf(READER, [POST, OTHER_POST]);
    const { deps } = harness({
      posts: { [POST]: postRecord(POST, 'PRIVATE'), [OTHER_POST]: postRecord(OTHER_POST, 'PRIVATE') },
      sockets: [reader],
    });

    await evictPostRoomReadersWithoutAccess(deps, POST);

    expect(reader.leave).toHaveBeenCalledWith(ROOMS.post(POST));
    expect(reader.leave).not.toHaveBeenCalledWith(ROOMS.post(OTHER_POST));
  });

  it('sans io, ne fait rien', async () => {
    const { deps } = harness({ posts: {}, sockets: [] });

    await expect(evictPostRoomReadersWithoutAccess({ ...deps, io: undefined }, POST)).resolves.toBeUndefined();
  });
});

describe('evictReadersFromPostRoomsTheyLost — un lien se rompt', () => {
  it('fait sortir le lecteur des seules salles qu’il a perdues, sur tous ses appareils', async () => {
    const phone = socketOf(READER, [POST, OTHER_POST]);
    const laptop = socketOf(READER, [POST]);
    const { deps } = harness({
      posts: { [POST]: postRecord(POST, 'PRIVATE'), [OTHER_POST]: postRecord(OTHER_POST, 'PUBLIC') },
      sockets: [phone, laptop],
    });

    await evictReadersFromPostRoomsTheyLost(deps, [READER]);

    expect(phone.leave).toHaveBeenCalledWith(ROOMS.post(POST));
    expect(phone.leave).not.toHaveBeenCalledWith(ROOMS.post(OTHER_POST));
    expect(laptop.leave).toHaveBeenCalledWith(ROOMS.post(POST));
  });

  it('laisse l’auteur dans la salle de sa propre publication', async () => {
    const author = socketOf(AUTHOR, [POST]);
    const { deps } = harness({ posts: { [POST]: postRecord(POST, 'PRIVATE') }, sockets: [author] });

    await evictReadersFromPostRoomsTheyLost(deps, [AUTHOR]);

    expect(author.leave).not.toHaveBeenCalled();
  });

  it('ne lève jamais : une panne de l’adaptateur se rapporte', async () => {
    const { deps, report } = harness({ posts: {}, sockets: [], fetchFails: true });

    await expect(evictReadersFromPostRoomsTheyLost(deps, [READER])).resolves.toBeUndefined();
    expect(report).toHaveBeenCalled();
  });
});
