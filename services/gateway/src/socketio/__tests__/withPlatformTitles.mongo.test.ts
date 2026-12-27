/**
 * #26473 — sur un MongoDB RÉEL, chaque room reçoit le même effectif que lorsque le rôle de plateforme se demandait compte
 * par compte : l'équipe et les administrateurs du groupe lisent l'entier, les autres le plafond, l'invité par lien compris.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, expect, it } from '@jest/globals';
import { GlobalUserRole } from '@meeshy/shared/types/role-types';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { makeChainableIO } from '../../__tests__/helpers/chainable-io';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../__tests__/helpers/mongod-suite';
import { roomDeliveries } from '../../__tests__/helpers/room-deliveries';
import { emitConversationMemberCountEvent, type MemberCountAudienceTarget } from '../emitConversationMemberCount';
import { withPlatformTitles } from '../withPlatformTitles';

const ROLES = Object.values(GlobalUserRole);
const SIZE = 230;

describeWithMongod('withPlatformTitles', () => {
  let replicaSet: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let conversationId: string;

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
    prisma = realPrisma(replicaSet.url('platform_titles'));
    conversationId = (await prisma.conversation.create({ data: { identifier: 'grand-groupe', type: 'group' } })).id;
    for (let i = 0; i < SIZE; i += 1) {
      const user = await prisma.user.create({
        data: { username: `u${i}`, displayName: `U ${i}`, firstName: 'U', lastName: `${i}`, email: `u${i}@example.test`, password: 'x', referralCode: `r${i}`, role: ROLES[i] ?? 'USER' },
      });
      await prisma.participant.create({
        data: { conversationId, userId: user.id, type: 'user', displayName: `U ${i}`, permissions: {}, isActive: true, role: ['creator', 'admin', 'ADMIN', 'moderator'][i - 100] ?? 'member' },
      });
    }
    await prisma.participant.create({ data: { conversationId, type: 'anonymous', displayName: 'Invitée', permissions: {}, isActive: true, role: 'member' } });
  }, 60_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await replicaSet?.stop();
  });

  const delivered = (participants: ReadonlyArray<MemberCountAudienceTarget>) => {
    const io = makeChainableIO();
    emitConversationMemberCountEvent({
      io: io as never, conversationId, participants, event: SERVER_EVENTS.CONVERSATION_PARTICIPANT_LEFT,
      payload: { conversationId, userId: 'parti', displayName: 'Parti', leftAt: '' } as never, memberCount: participants.length,
    });
    return roomDeliveries(io._sendsFor(SERVER_EVENTS.CONVERSATION_PARTICIPANT_LEFT));
  };

  it('sert à chaque room la même charge que la lecture du compte de chaque membre', async () => {
    const where = { conversationId, isActive: true };
    const perAccount = await prisma.participant.findMany({ where, select: { id: true, userId: true, role: true, user: { select: { role: true } } } });
    const fromTeam = await withPlatformTitles(prisma, await prisma.participant.findMany({ where, select: { id: true, userId: true, role: true } }));

    const expected = delivered(perAccount);
    expect([...delivered(fromTeam)].sort()).toEqual([...expected].sort());
    // Le fil, et une room par membre.
    expect(expected.size).toBe(SIZE + 2);
    expect([...expected.values()].filter((payload) => payload.memberCount === SIZE + 1)).toHaveLength(6);
  });
});
