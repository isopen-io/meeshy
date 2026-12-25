/**
 * #26473 — sur un MongoDB RÉEL, un lien « deux invités à la fois » se rouvre quand un invité n'est plus là, quel que soit
 * le geste qui l'a fait partir, et se referme quand les deux places sont prises.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, expect, it } from '@jest/globals';
import { joinAsGuest } from '../../../../routes/conversations/link-admission-guest';
import type { ShareLinkWithConversation } from '../../../../routes/conversations/link-admission';
import { admitLinkEntry } from '../../../../services/conversations/linkAdmission';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../helpers/mongod-suite';

describeWithMongod('les places d’un lien partagé', () => {
  let replicaSet: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
    prisma = realPrisma(replicaSet.url('link_places'));
  }, 60_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await replicaSet?.stop();
  });

  const linkOf = async (slug: string): Promise<ShareLinkWithConversation> => {
    const host = await prisma.user.create({
      data: { username: slug, firstName: 'H', lastName: 'H', email: `${slug}@example.test`, password: 'x', referralCode: slug },
    });
    const conversation = await prisma.conversation.create({ data: { identifier: slug, type: 'group' } });
    return (await prisma.conversationShareLink.create({
      data: { linkId: slug, identifier: `mshy_${slug}`, conversationId: conversation.id, createdBy: host.id, maxConcurrentUsers: 2 },
      include: { conversation: true },
    })) as unknown as ShareLinkWithConversation;
  };

  const enter = async (link: ShareLinkWithConversation, firstName: string) => {
    const fresh = { ...link, ...(await prisma.conversationShareLink.findUniqueOrThrow({ where: { id: link.id } })) };
    const verdict = await admitLinkEntry({ prisma, link: fresh, conversation: link.conversation, identity: { kind: 'guest' }, request: { ip: '203.0.113.10' } });
    if (!verdict.granted) return null;
    const joined = await joinAsGuest(prisma, fresh, { firstName, lastName: 'T', language: 'fr' }, undefined, null);
    return joined.kind === 'joined' ? joined.participant.id : null;
  };

  it.each([
    ['retiré', { isActive: false, leftAt: new Date() }],
    ['banni', { isActive: false, leftAt: new Date(), bannedAt: new Date() }],
    ['banni sans que sa ligne soit fermée', { bannedAt: new Date() }],
  ])('un invité %s rend sa place, et une seule', async (_gesture, data) => {
    const link = await linkOf(`lien-${_gesture.length}`);
    const ana = await enter(link, 'Ana');
    expect(await enter(link, 'Ben')).toEqual(expect.any(String));
    expect(await enter(link, 'Cleo')).toBeNull();

    await prisma.participant.update({ where: { id: ana! }, data });

    expect(await enter(link, 'Cleo')).toEqual(expect.any(String));
    expect(await enter(link, 'Dan')).toBeNull();
  }, 30_000);
});
