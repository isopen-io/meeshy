/**
 * #20576 — une story mise « à la une » se lit et se commente après son échéance :
 * sa salle temps réel suit la même loi d'audience, ni plus ni moins.
 *
 * @jest-environment node
 */
import { it, expect, beforeAll, afterAll } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import { createStoryHighlight, readStoryHighlights } from '../storyHighlights';
import { resolveInteractionTarget, resolveRoomTarget } from '../postVisibility';

describeWithMongod('la salle d’une story à la une, échéance passée', () => {
  let replica: ReplicaSet;
  let prisma: PrismaClient;

  beforeAll(async () => {
    replica = await startReplicaSet();
    prisma = realPrisma(replica.url('alaune'));
  }, 90_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await replica?.stop();
  });

  const account = async (username: string) =>
    (await prisma.user.create({ data: { username, email: `${username}@example.test`, password: 'x', firstName: username, lastName: 'A' } })).id;

  it('s’ouvre à l’ami qui la lit, reste fermée au tiers, et se referme quand la story quitte l’album', async () => {
    const [alice, bob, tiers] = await Promise.all(['alice', 'bob', 'tiers'].map(account));
    await prisma.friendRequest.create({ data: { senderId: alice, receiverId: bob, status: 'accepted' } });
    const story = await prisma.post.create({
      data: { authorId: alice, type: 'STORY', visibility: 'FRIENDS', content: 'vacances', expiresAt: new Date(Date.now() - 86_400_000) },
    });
    const inRoom = async (reader: string) => (await resolveRoomTarget(prisma, story.id, reader)) !== null;
    expect([await inRoom(alice), await inRoom(bob)]).toEqual([true, false]);

    expect(await createStoryHighlight(prisma, alice, { title: 'Été', glyph: 'star', storyIds: [story.id] })).toMatchObject({ ok: true });
    const albums = await readStoryHighlights(prisma, { ownerId: alice, viewerId: bob, keepEmpty: false });
    expect(albums.flatMap((album) => album.storyIds)).toEqual([story.id]);
    expect(await resolveInteractionTarget(prisma, story.id, bob)).not.toBeNull();
    expect([await inRoom(bob), await inRoom(tiers)]).toEqual([true, false]);

    await prisma.storyHighlight.updateMany({ where: { ownerId: alice }, data: { storyIds: [] } });
    expect(await inRoom(bob)).toBe(false);
  }, 90_000);
});
