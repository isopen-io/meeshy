/** @jest-environment node */
/**
 * Qui est partie signale ce qu'elle a lu, et rien de plus (#26373), contre un
 * MongoDB réel : la fenêtre s'ouvre au plancher d'historique, se ferme à la fin
 * de sa lecture, et tout refus rend la réponse d'un identifiant inconnu.
 */
import Fastify, { type FastifyInstance } from 'fastify';
import { reportCreationRoutes } from '../../../routes/reports';
import { verifierCible, type Signalant } from '../../../routes/reports/target';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { aConversation, aMember, aMessage, anAccount, DAY, fromNow, HOUR, type World } from '../message-lifetime/mongo-world';

jest.setTimeout(120_000);

const ARRIVED = fromNow(-10 * DAY);
const ENDED = fromNow(-2 * DAY);
const NOWHERE = '000000000000000000000001';

/** Les façons de ne plus être là, telles que la base les écrit. */
const ENDINGS = {
  'partie, ou retirée par un administrateur': { isActive: false, leftAt: ENDED },
  'bannie': { isActive: false, leftAt: ENDED, bannedAt: ENDED },
  'bannie sans date de départ': { isActive: false, bannedAt: ENDED },
  'bannie, mais restée active en base': { isActive: true, bannedAt: ENDED },
  'conversation retirée de sa liste': { isActive: false, deletedForMe: ENDED },
} as const;

describeWithMongod('signaler ce qu’on a lu avant de partir (#26373)', () => {
  let mongo: ReplicaSet;
  let prisma: World;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('former_member'));
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });
  beforeEach(async () => {
    await prisma.$runCommandRaw({ dropDatabase: 1 });
  });

  const verdict = async (signalant: Signalant, type: 'message' | 'conversation', entityId: string) =>
    (await verifierCible({ prisma: prisma as never, signalant, type, entityId })).atteignable;

  /** Une conversation où quelqu'un écrit, et la personne qui l'a lue jusqu'à `seat`. */
  const aThread = async (seat: Record<string, unknown> = {}, guest = false) => {
    const [reader, harasser] = await Promise.all([anAccount(prisma), anAccount(prisma)]);
    const conversation = await aConversation(prisma);
    const author = await aMember(prisma, conversation.id, harasser.id);
    const member = await aMember(prisma, conversation.id, guest ? null : reader.id, { joinedAt: ARRIVED, ...seat });
    const writtenAt = (createdAt: Date) => aMessage(prisma, conversation.id, author.id, { createdAt });
    return { conversation, member, reader: guest ? { participantId: member.id } : { userId: reader.id }, writtenAt, account: reader };
  };

  it.each(Object.entries(ENDINGS))('%s : ce qu’elle a lu se signale, la conversation aussi, la suite non', async (_label, ending) => {
    const { conversation, reader, writtenAt } = await aThread(ending);
    const [read, after] = await Promise.all([writtenAt(fromNow(-3 * DAY)), writtenAt(fromNow(-DAY))]);

    expect(await verdict(reader, 'message', read.id)).toBe(true);
    expect(await verdict(reader, 'conversation', conversation.id)).toBe(true);
    expect(await verdict(reader, 'message', after.id)).toBe(false);
  });

  it('la première fin compte : partie puis bannie, elle n’a rien lu entre les deux', async () => {
    const { reader, writtenAt } = await aThread({ isActive: false, leftAt: fromNow(-4 * DAY), bannedAt: ENDED });
    const between = await writtenAt(fromNow(-3 * DAY));

    expect(await verdict(reader, 'message', between.id)).toBe(false);
  });

  it('le plancher d’historique borne comme pendant la lecture', async () => {
    const closed = await aThread({ ...ENDINGS['bannie'], permissions: { canSendMessages: true, canViewHistory: false } });
    const open = await aThread(ENDINGS['bannie']);
    const beforeArrival = fromNow(-11 * DAY);

    expect(await verdict(closed.reader, 'message', (await closed.writtenAt(beforeArrival)).id)).toBe(false);
    expect(await verdict(closed.reader, 'message', (await closed.writtenAt(fromNow(-9 * DAY))).id)).toBe(true);
    expect(await verdict(open.reader, 'message', (await open.writtenAt(beforeArrival)).id)).toBe(true);
  });

  it('un invité signale par sa ligne, dans sa conversation et nulle part ailleurs', async () => {
    const [here, elsewhere] = [await aThread({}, true), await aThread()];

    expect(await verdict(here.reader, 'message', (await here.writtenAt(fromNow(-HOUR))).id)).toBe(true);
    expect(await verdict(here.reader, 'message', (await elsewhere.writtenAt(fromNow(-HOUR))).id)).toBe(false);
    expect(await verdict(here.reader, 'conversation', elsewhere.conversation.id)).toBe(false);
  });

  it('un lien d’entrée échu ferme la lecture à son échéance', async () => {
    const { account, conversation, reader, member, writtenAt } = await aThread();
    const link = await prisma.conversationShareLink.create({
      data: { linkId: 'mshy_echu', identifier: 'echu', conversationId: conversation.id, createdBy: account.id, allowViewHistory: true, expiresAt: ENDED } as never,
    });
    await prisma.participant.update({ where: { id: member.id }, data: { shareLinkId: link.id } });

    expect(await verdict(reader, 'message', (await writtenAt(fromNow(-3 * DAY))).id)).toBe(true);
    expect(await verdict(reader, 'message', (await writtenAt(fromNow(-DAY))).id)).toBe(false);
  });

  it('une participation finie sans date, ou absente, n’ouvre rien', async () => {
    const undated = await aThread({ isActive: false });
    const { conversation, writtenAt } = await aThread();
    const stranger = { userId: (await anAccount(prisma)).id };

    expect(await verdict(undated.reader, 'message', (await undated.writtenAt(fromNow(-3 * DAY))).id)).toBe(false);
    expect(await verdict(undated.reader, 'conversation', undated.conversation.id)).toBe(false);
    expect(await verdict(stranger, 'message', (await writtenAt(fromNow(-HOUR))).id)).toBe(false);
    expect(await verdict(stranger, 'conversation', conversation.id)).toBe(false);
  });

  it('par la route : le signalement s’écrit, et chaque refus répond comme un identifiant inconnu', async () => {
    const { reader, account, writtenAt } = await aThread(ENDINGS['bannie']);
    const [read, after] = await Promise.all([writtenAt(fromNow(-3 * DAY)), writtenAt(fromNow(-DAY))]);
    const app: FastifyInstance = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('authenticate', async (request: { authContext?: unknown }) => {
      request.authContext = { isAuthenticated: true, isAnonymous: false, userId: account.id, registeredUser: { id: account.id, role: 'USER', username: account.username } };
    });
    app.decorate('prisma', prisma as never);
    await app.register(reportCreationRoutes, { prefix: '/reports' });
    const report = async (reportedEntityId: string) => {
      const { statusCode, body } = await app.inject({ method: 'POST', url: '/reports', payload: { reportedType: 'message', reportedEntityId, reportType: 'harassment' } });
      return { statusCode, body };
    };

    expect((await report(read.id)).statusCode).toBe(201);
    expect(await report(after.id)).toEqual(await report(NOWHERE));
    expect((await report(after.id)).statusCode).toBe(404);
    expect(await prisma.report.findMany({ select: { reportedEntityId: true, reporterId: true } })).toEqual([{ reportedEntityId: read.id, reporterId: reader.userId }]);
    await app.close();
  });
});
