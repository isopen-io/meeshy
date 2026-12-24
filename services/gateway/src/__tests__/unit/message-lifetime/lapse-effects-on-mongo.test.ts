/**
 * #26334 — ce qui part avec un message arrivé à échéance, sur un MongoDB réel :
 * son lien court et la position en direct qu'il montrait, sauf si un autre
 * message les porte encore.
 *
 * @jest-environment node
 */
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { MessageLifetimeSweepService } from '../../../services/MessageLifetimeSweepService';
import { account, conversation, fromNow, HOUR, member, message, MINUTE, received, type RealPrisma } from './world-on-mongo';

jest.setTimeout(120_000);

const FIVE_MINUTES = 300;
const TOKEN = 'abc123';
const LINKED = { content: `voir m+${TOKEN}` };

describeWithMongod('ce qui part avec un message échu, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: RealPrisma;
  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('message_lapse_effects'));
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });
  beforeEach(async () => { await prisma.$runCommandRaw({ dropDatabase: 1 }); });

  const lapsed = received(FIVE_MINUTES, fromNow(-10 * MINUTE));
  const living = received(FIVE_MINUTES, fromNow(-MINUTE));
  const stopped = jest.fn<void, [string, string]>();
  const sweep = (db: RealPrisma = prisma) => {
    const manager = { getIO: () => null, enqueueOfflineMessageMutation: async () => undefined, endLiveLocationForDepartedMember: stopped };
    return new MessageLifetimeSweepService(db as never, { resolveManager: () => manager }).sweep(undefined);
  };

  /** Une personne dans deux groupes, dont le premier fait vivre ses messages cinq minutes. */
  const world = async () => {
    const author = await account(prisma);
    const here = await conversation(prisma, { messageLifetimeSeconds: FIVE_MINUTES });
    const elsewhere = await conversation(prisma);
    const [mine, theirs] = [await member(prisma, here.id, author.id), await member(prisma, elsewhere.id, author.id)];
    return {
      author, here,
      write: (over: Record<string, unknown>) => message(prisma, here.id, mine.id, over),
      forward: (sourceId: string, over: Record<string, unknown> = {}) =>
        message(prisma, elsewhere.id, theirs.id, { ...LINKED, forwardedFromId: sourceId, forwardedFromConversationId: here.id, ...over }),
    };
  };

  describe('le lien court', () => {
    /** Le lien que le premier message de la conversation a créé. */
    const linked = async () => {
      const { here, write, forward } = await world();
      await prisma.trackingLink.create({
        data: { token: TOKEN, originalUrl: 'https://exemple.test/a', shortUrl: `/l/${TOKEN}`, targetType: 'EXTERNAL', conversationId: here.id, isActive: true },
      });
      return { write: (over: Record<string, unknown>) => write({ ...LINKED, ...over }), forward };
    };
    const opensAfterSweep = async () => {
      await sweep();
      return (await prisma.trackingLink.findUniqueOrThrow({ where: { token: TOKEN }, select: { isActive: true } })).isActive;
    };

    it('porté par lui seul, il se ferme', async () => {
      const { write } = await linked();
      await write(lapsed);
      expect(await opensAfterSweep()).toBe(false);
    });

    it('porté par un autre message vivant de la conversation, il reste ouvert', async () => {
      const { write } = await linked();
      await write(lapsed);
      await write(living);
      expect(await opensAfterSweep()).toBe(true);
    });

    it('montré par une copie transférée dans une autre conversation, il reste ouvert', async () => {
      const { write, forward } = await linked();
      await forward((await write(lapsed)).id);
      expect(await opensAfterSweep()).toBe(true);
    });

    it('transférée depuis une première copie supprimée, la seconde le garde ouvert aussi', async () => {
      const { write, forward } = await linked();
      const first = await forward((await write(lapsed)).id, { deletedAt: fromNow(-MINUTE) });
      await forward(first.id);
      expect(await opensAfterSweep()).toBe(true);
    });

    it('la même adresse écrite deux fois : la copie de la première, déjà échue, le garde ouvert à la fin de la seconde', async () => {
      const { write, forward } = await linked();
      const gone = fromNow(-HOUR);
      const first = await write({ ...received(FIVE_MINUTES, fromNow(-2 * HOUR)), lifetimeAnnouncedAt: gone, deletedAt: gone });
      await forward(first.id);
      await write(lapsed);
      expect(await opensAfterSweep()).toBe(true);
    });
  });

  describe('la position en direct', () => {
    beforeEach(() => stopped.mockClear());

    /** La carte d'un partage qui court jusqu'à `until`. */
    const card = (until: Date) => ({ metadata: { liveLocation: { durationMinutes: 60, startedAt: fromNow(-10 * MINUTE).toISOString(), expiresAt: until.toISOString() } } });

    it('s’arrête avec la carte qui la montrait', async () => {
      const { author, here, write } = await world();
      await write({ ...lapsed, ...card(fromNow(HOUR)) });
      await sweep();
      expect(stopped.mock.calls).toEqual([[here.id, author.id]]);
    });

    it.each([
      ['déjà terminée, elle ne s’arrête pas deux fois', card(fromNow(-MINUTE))],
      ['un message sans carte n’arrête rien', {}],
    ])('%s', async (_name, over) => {
      const { write } = await world();
      await write({ ...lapsed, ...over });
      await sweep();
      expect(stopped).not.toHaveBeenCalled();
    });

    it.each([
      ['une carte plus récente du même auteur la montre encore : elle continue', living, 0],
      ['une carte plus récente, mais supprimée, ne la montre plus : elle s’arrête', { ...living, deletedAt: fromNow(-MINUTE) }, 1],
    ])('%s', async (_name, newer, times) => {
      const { write } = await world();
      await write({ ...lapsed, ...card(fromNow(HOUR)) });
      await write({ ...newer, ...card(fromNow(HOUR)) });
      await sweep();
      expect(stopped).toHaveBeenCalledTimes(times);
    });

    it('sans savoir si une autre carte la montre, elle s’arrête, et la fin du message s’annonce quand même', async () => {
      const { write } = await world();
      const row = await write({ ...lapsed, ...card(fromNow(HOUR)) });
      const blind = new Proxy(prisma, {
        get: (target, key) => {
          const model = Reflect.get(target, key);
          if (key !== 'message') return model;
          return new Proxy(model as object, {
            get: (messages, method) => (method === 'findRaw'
              ? async (query: { filter: Record<string, unknown> }) => {
                  if ('metadata.liveLocation.expiresAt' in query.filter) throw new Error('socket timeout');
                  return prisma.message.findRaw(query as never);
                }
              : Reflect.get(messages, method)),
          });
        },
      }) as RealPrisma;
      expect(await sweep(blind)).toEqual({ announced: 1 });
      expect(stopped).toHaveBeenCalledTimes(1);
      expect(await prisma.message.findUniqueOrThrow({ where: { id: row.id }, select: { deletedAt: true } })).toEqual({ deletedAt: expect.any(Date) });
    });
  });
});
