/**
 * #26467 — une traduction arrive APRÈS l'envoi : entre-temps le message a pu être
 * supprimé, ou une autre langue s'écrire depuis une autre passerelle. Sur un MongoDB
 * réel : la condition vit dans l'écriture, ce qu'aucun double ne prouve.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { EventEmitter } from 'events';
import { randomBytes } from 'node:crypto';

const zmq = Object.assign(new EventEmitter(), { close: async () => undefined });
jest.mock('../../ZmqSingleton', () => ({ ZMQSingleton: { getInstance: jest.fn(async () => zmq) } }));

import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import { MessageTranslationService } from '../MessageTranslationService';

type Stored = Record<string, { readonly text: string; readonly createdAt: string; readonly updatedAt: string; readonly isEncrypted: boolean }>;

const newId = (): string => randomBytes(12).toString('hex');
const settled = async (seen: () => Promise<boolean> | boolean) => {
  for (let i = 0; i < 400 && !(await seen()); i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
};

describeWithMongod('une traduction de message à son arrivée', () => {
  let replicaSet: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  const services: MessageTranslationService[] = [];

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
    prisma = realPrisma(replicaSet.url('translation_arrival'));
  }, 60_000);

  afterAll(async () => {
    for (const service of services) await service.close();
    await prisma?.$disconnect();
    await replicaSet?.stop();
  });

  const start = async (client: unknown = prisma) => {
    const service = new MessageTranslationService(client as never);
    await service.initialize();
    services.push(service);
    const announced: string[] = [];
    service.on('translationReady', ({ targetLanguage }) => announced.push(targetLanguage));
    const arrive = (messageId: string, targetLanguage: string, translatedText: string) =>
      (service as unknown as { _handleTranslationCompleted(event: object): Promise<void> })._handleTranslationCompleted({
        taskId: newId(), targetLanguage,
        result: { messageId, sourceLanguage: 'fr', targetLanguage, translatedText, confidenceScore: 0.9, processingTime: 0.1, modelType: 'basic' },
      });
    return { service, announced, arrive };
  };

  const sent = async () => {
    const userId = newId();
    const conversationId = newId();
    const { id: senderId } = await prisma.participant.create({
      data: { conversationId, userId, type: 'user', displayName: 'Ana', permissions: {}, isActive: true },
    });
    const { id } = await prisma.message.create({ data: { conversationId, senderId, content: 'Où est la gare ?', originalLanguage: 'fr' } });
    return { id, userId };
  };

  const read = async (id: string) => {
    const row = await prisma.message.findUnique({ where: { id }, select: { translations: true, updatedAt: true } });
    return { translations: row?.translations as unknown as Stored | null, updatedAt: row!.updatedAt };
  };

  const deletedAfterEachRead = (id: string) =>
    prisma.$extends({
      query: {
        message: {
          findUnique: async ({ args, query }) => {
            const row = await query(args);
            await prisma.message.update({ where: { id }, data: { deletedAt: new Date(), translations: null } });
            return row;
          },
        },
      },
    });

  it('ne revient pas sur un message supprimé pendant sa sauvegarde, et ne s annonce pas', async () => {
    const { id, userId } = await sent();
    const { service, announced, arrive } = await start(deletedAfterEachRead(id));

    await arrive(id, 'en', 'Where is the station?');

    expect((await read(id)).translations).toBeNull();
    expect(announced).toEqual([]);
    expect(await service.getTranslation(id, 'en', 'fr')).toBeNull();
    expect(await prisma.userStats.findUnique({ where: { userId } })).toBeNull();
  });

  it('garde toutes les langues quand deux passerelles écrivent en même temps', async () => {
    const [one, two] = [await start(), await start()];
    const ids = await Promise.all(Array.from({ length: 30 }, async () => (await sent()).id));

    await Promise.all(ids.flatMap((id) => [one.arrive(id, 'en', 'Hello'), two.arrive(id, 'es', 'Hola'), one.arrive(id, 'de', 'Hallo')]));

    const languages = await Promise.all(ids.map(async (id) => Object.keys((await read(id)).translations ?? {}).sort().join()));
    expect([...new Set(languages)]).toEqual(['de,en,es']);
  });

  it('remplace une langue sans toucher aux autres, en gardant sa date de création', async () => {
    const { id } = await sent();
    const { arrive } = await start();
    await arrive(id, 'en', 'first');
    await arrive(id, 'es', 'primero');
    const before = (await read(id)).translations!;

    await arrive(id, 'en', 'second');

    const after = (await read(id)).translations!;
    expect(after.en).toMatchObject({ text: 'second', createdAt: before.en!.createdAt });
    expect(after.en!.updatedAt >= before.en!.updatedAt).toBe(true);
    expect(after.es).toEqual(before.es);
  });

  it('fait avancer la date du message : un appareil hors ligne la reçoit à sa prochaine synchronisation', async () => {
    const { id } = await sent();
    const { arrive } = await start();
    const before = (await read(id)).updatedAt;
    await new Promise((resolve) => setTimeout(resolve, 20));

    await arrive(id, 'en', 'Where is the station?');

    expect((await read(id)).updatedAt.getTime()).toBeGreaterThan(before.getTime());
  });

  it('range à la lettre un texte qui commence par un dollar', async () => {
    const { id } = await sent();
    const { arrive } = await start();

    await arrive(id, 'en', '$content costs $5');

    expect((await read(id)).translations?.en?.text).toBe('$content costs $5');
  });

  it.each([
    ['un tableau, forme des anciennes lignes', []],
    ['un texte', 'illisible'],
  ])('se range sur un message dont le champ porte %s', async (_label, legacy) => {
    const { id } = await sent();
    await prisma.$runCommandRaw({ update: 'Message', updates: [{ q: { _id: { $oid: id } }, u: { $set: { translations: legacy } } }] });
    const { announced, arrive } = await start();

    await arrive(id, 'en', 'Hello');
    await arrive(id, 'es', 'Hola');

    const stored = (await read(id)).translations;
    expect([stored?.en?.text, stored?.es?.text]).toEqual(['Hello', 'Hola']);
    expect(announced).toEqual(['en', 'es']);
  });

  it('compte une traduction de plus pour l auteur', async () => {
    const { id, userId } = await sent();
    const { arrive } = await start();
    const used = async () => (await prisma.userStats.findUnique({ where: { userId } }))?.translationsUsed;

    await arrive(id, 'en', 'one');
    await settled(async () => (await used()) === 1);
    await arrive(id, 'es', 'dos');
    await settled(async () => (await used()) === 2);

    expect(await used()).toBe(2);
  });

  it('se range et s annonce même quand l auteur du message n existe plus', async () => {
    const { id } = await sent();
    await prisma.$runCommandRaw({ update: 'Message', updates: [{ q: { _id: { $oid: id } }, u: { $set: { senderId: null } } }] });
    const { announced, arrive } = await start();

    await arrive(id, 'en', 'Hello');

    expect((await read(id)).translations?.en?.text).toBe('Hello');
    expect(announced).toEqual(['en']);
  });
});
