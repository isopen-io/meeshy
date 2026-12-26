/**
 * Un push livré AJOUTE « poussé » à l'état de livraison, sur un MongoDB réel (#26478). Le service relisait cet état
 * puis le réécrivait entier : ce que le résumé par e-mail y posait entre les deux était effacé, et la personne
 * recevait le même résumé une seconde fois.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, expect, it, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { mergeNotificationDelivery } from '../../../../jobs/notification-delivery';
import { NotificationService } from '../../../../services/notifications/NotificationService';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../helpers/mongod-suite';

jest.mock('../../../../utils/logger-enhanced', () => (jest.requireActual('../../../helpers/notification-service-doubles') as { makeLoggerEnhancedModule: () => unknown }).makeLoggerEnhancedModule());
jest.setTimeout(120_000);

const READER = '64a000000000000000000001';

describeWithMongod('l’état de livraison après un push, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: PrismaClient;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('livraison'));
    await prisma.user.create({ data: { id: READER, username: 'ana', email: 'ana@example.org', password: 'x', firstName: 'A', lastName: 'B' } });
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  /** Le même client, dont CHAQUE écriture sur l'état de livraison est devancée par celle du résumé par e-mail. */
  const withDigestJustBefore = (digest: () => Promise<void>): PrismaClient => new Proxy(prisma, {
    get(target, key) {
      if (key === '$runCommandRaw') return async (command: never) => { await digest(); return target.$runCommandRaw(command); };
      if (key !== 'notification') return Reflect.get(target, key) as unknown;
      return new Proxy(target.notification, {
        get: (model, method) => method === 'update'
          ? async (args: never) => { await digest(); return model.update(args); }
          : Reflect.get(model, method) as unknown,
      });
    },
  });

  async function pushOne(delivery: 'laissé' | 'nul', digest = async (_id: string): Promise<void> => undefined): Promise<unknown> {
    let id = '';
    const service = new NotificationService(withDigestJustBefore(() => digest(id)));
    service.setPushNotificationService({
      sendToUser: async () => {
        ({ id } = await prisma.notification.findFirstOrThrow({ where: { userId: READER }, orderBy: { createdAt: 'desc' }, select: { id: true } }));
        if (delivery === 'nul') await prisma.$runCommandRaw({ update: 'Notification', updates: [{ q: { _id: { $oid: id } }, u: { $set: { delivery: null } } }] });
        return [{ success: true, tokenId: 't1' }];
      },
    } as never);
    await service.createNotification({ userId: READER, type: 'system', priority: 'normal', content: 'Bonjour', context: {}, metadata: {} } as never);
    for (let tries = 0; tries < 100; tries += 1) {
      const row = await prisma.notification.findFirst({ where: { userId: READER }, orderBy: { createdAt: 'desc' }, select: { delivery: true } });
      if ((row?.delivery as { pushSent?: boolean } | null)?.pushSent === true) return row?.delivery;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('le push n’a jamais été noté');
  }

  it('garde « e-mail envoyé », posé juste avant l’écriture du push', async () => {
    const delivery = await pushOne('laissé', (id) => mergeNotificationDelivery(prisma, [id], { emailSent: true, emailSentAt: '2026-12-25T18:00:00.000Z' }));

    expect(delivery).toEqual({ emailSent: true, emailSentAt: '2026-12-25T18:00:00.000Z', pushSent: true });
  });

  it('note le push sur une ligne dont l’état est nul', async () => {
    expect(await pushOne('nul')).toEqual({ pushSent: true });
  });
});
