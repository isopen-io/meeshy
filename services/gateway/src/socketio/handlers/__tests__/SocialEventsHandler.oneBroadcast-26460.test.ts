/**
 * Publier s'encode une fois, pas une fois par destinataire (#26460).
 *
 * Socket.IO encode la charge et la publie dans Redis à CHAQUE émission, même vers une room vide. Une
 * publication dans une communauté de 5 000 membres bloquait donc la passerelle un quart de seconde.
 * Une émission nomme toutes ses rooms d'un coup : mêmes lecteurs, une charge. Le danger est la liste
 * vide : `io.to([])` s'adresse à TOUT le monde.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { Post } from '@meeshy/shared/types/post';
import { makeChainableIO } from '../../../__tests__/helpers/chainable-io';
import { SocialEventsHandler } from '../SocialEventsHandler';

const AUTHOR = 'author';
const FRIENDS = ['friend-1', 'friend-2', 'friend-3'];
const feedOf = (ids: readonly string[]): string[] => ids.map((id) => ROOMS.feed(id));

function scene(friends: readonly string[] = FRIENDS) {
  const none = async () => [];
  const prisma = {
    userRelation: { findUnique: async () => null, findMany: none },
    friendRequest: { findMany: async () => friends.map((receiverId) => ({ senderId: AUTHOR, receiverId })) },
    communityMember: { findMany: none },
    user: { findMany: none, findRaw: none, findUnique: async () => null, findFirst: async () => null },
  };
  const io = makeChainableIO();
  return { io, handler: new SocialEventsHandler({ io: io as never, prisma: prisma as never }) };
}

const post = (visibility: string) => ({ id: 'post-1', authorId: AUTHOR, type: 'POST', visibility, content: 'bonjour' }) as unknown as Post;

describe('la publication d’un post', () => {
  it('part vers toute l’audience en une émission, puis vers l’auteur', async () => {
    const { io, handler } = scene();
    await handler.broadcastPostCreated(post('PUBLIC'), AUTHOR);
    expect(io._sendsFor(SERVER_EVENTS.POST_CREATED).map(({ rooms }) => rooms)).toEqual([feedOf(FRIENDS), feedOf([AUTHOR])]);
  });

  it('sans destinataire, n’atteint que l’auteur et ne nomme jamais une liste vide', async () => {
    const { io, handler } = scene();
    await handler.broadcastPostCreated(post('PRIVATE'), AUTHOR);
    expect(io.to.mock.calls.map(([rooms]) => [rooms].flat())).toEqual([feedOf([AUTHOR])]);
  });
});

describe('le retrait d’une story', () => {
  it('nomme les amis et l’auteur en une émission', async () => {
    const { io, handler } = scene();
    await handler.broadcastStoryDeleted('story-1', AUTHOR);
    expect(io._sent.map(({ rooms }) => rooms)).toEqual([feedOf([...FRIENDS, AUTHOR])]);
  });

  it('sans ami, n’atteint que l’auteur', async () => {
    const { io, handler } = scene([]);
    await handler.broadcastStoryDeleted('story-1', AUTHOR);
    expect(io._sent.map(({ rooms }) => rooms)).toEqual([feedOf([AUTHOR])]);
  });
});
