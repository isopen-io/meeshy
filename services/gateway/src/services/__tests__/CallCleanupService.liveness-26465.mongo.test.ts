/**
 * LE RAMASSE-MIETTES JUGE CHAQUE LIGNE D'UN APPEL, PAS LEUR NOMBRE (#26465).
 *
 * Une ligne qui n'avait jamais battu n'entrait pas au compte des silencieuses :
 * un appel où elle restait ne se fermait plus jamais, et la conversation
 * refusait tout nouvel appel jusqu'au redémarrage. L'inverse coûterait plus
 * cher : un appel vivant ne doit JAMAIS être fermé, surtout pas juste après un
 * redémarrage, quand personne n'a encore pu battre. Base et `CallService` réels.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, expect, it, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }
}));

import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../__tests__/helpers/mongod-suite';
import { CallCleanupService } from '../CallCleanupService';
import { CallService } from '../CallService';

jest.setTimeout(120_000);

const SECOND = 1_000;
const HOUR = 3_600 * SECOND;

/** Une ligne vivante de l'appel : son âge, son dernier battement en mémoire, et le dernier écrit en base. */
type Line = {
  readonly joinedMsAgo: number;
  readonly beatMsAgo?: number;
  readonly savedMsAgo?: number;
  readonly backgrounded?: true;
};

const permissions = {
  canSendMessages: true, canSendFiles: true, canSendImages: true, canSendVideos: true,
  canSendAudios: true, canSendLocations: true, canSendLinks: true
};

describeWithMongod('le ramasse-miettes des appels juge ligne par ligne (#26465)', () => {
  let replicaSet: ReplicaSet;
  let prisma: PrismaClient;

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
    prisma = realPrisma(replicaSet.url('call-liveness'));
  });

  afterAll(async () => {
    await prisma?.$disconnect();
    await replicaSet?.stop();
  });

  const inThePast = <T,>(msAgo: number, act: () => T): T => {
    const then = Date.now() - msAgo;
    const clock = jest.spyOn(Date, 'now').mockReturnValue(then);
    try {
      return act();
    } finally {
      clock.mockRestore();
    }
  };

  /** Ce que devient, au passage du ramasse-miettes, un appel fait de ces lignes. */
  const sweep = async (lines: readonly Line[], { bootedMsAgo = 24 * HOUR, startedMsAgo = 4 * HOUR } = {}) => {
    const callService = new CallService(prisma);
    try {
      const conversation = await prisma.conversation.create({ data: { identifier: `l-${Date.now()}-${Math.random()}`, type: 'group' } });
      const participants = await Promise.all(lines.map((_, index) => prisma.participant.create({
        data: { conversationId: conversation.id, type: 'anonymous', displayName: `p${index}`, role: 'member', language: 'fr', isActive: true, permissions }
      })));
      const call = await prisma.callSession.create({
        data: { conversationId: conversation.id, initiatorId: participants[0]!.id, status: 'active', startedAt: new Date(Date.now() - startedMsAgo), answeredAt: new Date(Date.now() - startedMsAgo) }
      });
      await Promise.all(lines.map((line, index) => prisma.callParticipant.create({
        data: {
          callSessionId: call.id, participantId: participants[index]!.id, role: 'participant',
          joinedAt: new Date(Date.now() - line.joinedMsAgo),
          ...(line.savedMsAgo === undefined ? {} : { lastHeartbeatAt: new Date(Date.now() - line.savedMsAgo) })
        }
      })));
      lines.forEach((line, index) => {
        if (line.backgrounded) callService.recordParticipantBackgrounded(call.id, participants[index]!.id);
        if (line.beatMsAgo !== undefined) inThePast(line.beatMsAgo, () => callService.recordHeartbeat(call.id, participants[index]!.id));
      });
      const { errors } = await new CallCleanupService(prisma, callService, new Date(Date.now() - bootedMsAgo)).runCleanup();
      const after = await prisma.callSession.findUniqueOrThrow({ where: { id: call.id } });
      await prisma.callSession.updateMany({ where: { id: call.id }, data: { status: 'ended' } });
      return { closed: after.status === 'ended', errors };
    } finally {
      callService.destroy();
    }
  };

  it.each<readonly [string, number]>([
    ['avant le plafond de deux heures', 1 * HOUR],
    ['après le plafond de deux heures', 4 * HOUR]
  ])('ferme un appel où l’une s’est tue et l’autre n’a jamais battu, %s', async (_label, startedMsAgo) => {
    expect(await sweep([{ joinedMsAgo: startedMsAgo, beatMsAgo: 10 * 60 * SECOND }, { joinedMsAgo: startedMsAgo }], { startedMsAgo }))
      .toEqual({ closed: true, errors: 0 });
  });

  it.each<readonly [string, readonly Line[], { bootedMsAgo?: number }]>([
    ['une personne qui bat encore', [{ joinedMsAgo: 4 * HOUR, beatMsAgo: 10 * 60 * SECOND }, { joinedMsAgo: 4 * HOUR, beatMsAgo: 10 * SECOND }], {}],
    ['une personne qui vient de rejoindre et n’a pas encore battu', [{ joinedMsAgo: 4 * HOUR, beatMsAgo: 10 * 60 * SECOND }, { joinedMsAgo: 5 * SECOND }], {}],
    ['une personne dont le battement est arrivé par une autre passerelle', [{ joinedMsAgo: 4 * HOUR, beatMsAgo: 10 * 60 * SECOND }, { joinedMsAgo: 4 * HOUR, savedMsAgo: 20 * SECOND }], {}],
    ['une personne passée d’une passerelle à l’autre', [{ joinedMsAgo: 4 * HOUR, beatMsAgo: 10 * 60 * SECOND, savedMsAgo: 20 * SECOND }], {}],
    ['une personne en arrière-plan, muette depuis quatre minutes', [{ joinedMsAgo: 4 * HOUR, beatMsAgo: 4 * 60 * SECOND, backgrounded: true }], {}],
    ['un appel de quatre heures, la passerelle redémarrée depuis cinq secondes', [{ joinedMsAgo: 4 * HOUR, savedMsAgo: 15 * 60 * SECOND }, { joinedMsAgo: 4 * HOUR }], { bootedMsAgo: 5 * SECOND }],
    ['un appel de quatre heures dont une seule a repris, cent secondes après le redémarrage', [{ joinedMsAgo: 4 * HOUR, beatMsAgo: 90 * SECOND }, { joinedMsAgo: 4 * HOUR }], { bootedMsAgo: 100 * SECOND }]
  ])('épargne %s', async (_label, lines, options) => {
    expect(await sweep(lines, options)).toEqual({ closed: false, errors: 0 });
  });

  it('ferme l’appel que personne n’a repris, une fenêtre entière après le redémarrage', async () => {
    expect(await sweep([{ joinedMsAgo: 4 * HOUR, savedMsAgo: 15 * 60 * SECOND }, { joinedMsAgo: 4 * HOUR }], { bootedMsAgo: 130 * SECOND }))
      .toEqual({ closed: true, errors: 0 });
  });
});
