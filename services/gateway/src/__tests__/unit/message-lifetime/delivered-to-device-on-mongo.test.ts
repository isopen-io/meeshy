/**
 * #26334 — le minuteur d'une directe part de la REMISE d'un message à
 * l'appareil, jamais d'un accusé par plage : ouvrir un fil après 80 messages en
 * sert 30, et les 50 autres ne meurent pas sans avoir été vus. La vraie page, le
 * vrai accusé, un MongoDB réel.
 *
 * @jest-environment node
 */
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { registerMessagesRoutes } from '../../../routes/conversations/messages';
import { MessageLifetimeSweepService } from '../../../services/MessageLifetimeSweepService';
import { MessageReadStatusService } from '../../../services/MessageReadStatusService';
import { PrivacyPreferencesService } from '../../../services/PrivacyPreferencesService';
import { clearPrivacyPreferencesCache } from '../../../services/preferences/privacy-cache';
import { autoDeliverToOnlineRecipients } from '../../../socketio/autoDeliveryReceipt';
import { awaiting, directWorld, fromNow, HOUR, message, MINUTE, type RealPrisma } from './world-on-mongo';

jest.setTimeout(120_000);

const ONE_MINUTE = 60;
const settled = () => new Promise((resolve) => setTimeout(resolve, 400));

type Room = { readonly to: () => Room; readonly emit: () => boolean };
const silentRoom: Room = { to: () => silentRoom, emit: () => true };

describeWithMongod('ce qui arme le minuteur d’une directe, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: RealPrisma;
  let app: FastifyInstance;
  let reader = '';

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('message_lifetime_delivered'));
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    Object.assign(app, { socketIOHandler: { getManager: () => null }, notificationService: null });
    const asReader = async (request: FastifyRequest) => {
      Object.assign(request, {
        authContext: { type: 'registered', isAuthenticated: true, isAnonymous: false, userId: reader, registeredUser: { id: reader, role: 'USER' } },
      });
    };
    registerMessagesRoutes(app, prisma as never, {} as never, asReader, asReader);
    await app.ready();
  });
  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await mongo?.stop();
  });
  beforeEach(async () => {
    clearPrivacyPreferencesCache();
    await prisma.$runCommandRaw({ dropDatabase: 1 });
  });

  /** Alice a écrit `count` messages pendant que Bob était absent ; `ids` va du plus ancien au plus récent. */
  const unreadThread = async (count: number) => {
    const world = await directWorld(prisma, ONE_MINUTE);
    reader = world.bob.id;
    const sent = await Promise.all(Array.from({ length: count }, (_, n) =>
      message(prisma, world.conv.id, world.a.id, { content: `m${n}`, ...awaiting(ONE_MINUTE, fromNow(-HOUR + n * 1000)) })));
    return { ...world, ids: sent.map(({ id }) => id) };
  };
  const armed = async (conversationId: string) =>
    (await prisma.message.findMany({
      where: { conversationId, lifetimeStartedAt: { not: null } }, select: { id: true }, orderBy: { createdAt: 'asc' },
    })).map(({ id }) => id);
  const receipts = () => new MessageReadStatusService(prisma as never);
  const opens = async (conversationId: string, query: string) => {
    const response = await app.inject({ method: 'GET', url: `/conversations/${conversationId}/messages?${query}` });
    expect(response.statusCode).toBe(200);
    await settled();
    return (response.json() as { data: Array<{ id: string }> }).data.map(({ id }) => id);
  };

  it('un accusé par plage n’arme rien : il couvre des messages que rien n’a remis', async () => {
    const { conv, b, ids } = await unreadThread(80);
    await receipts().markMessagesAsReceived(b.id, conv.id);
    expect(await prisma.messageStatusEntry.count({ where: { participantId: b.id, messageId: { in: ids }, deliveredAt: { not: null } } })).toBe(80);
    expect(await armed(conv.id)).toEqual([]);
  });

  it('une page arme les messages qu’elle sert, et eux seuls', async () => {
    const { conv, ids } = await unreadThread(80);
    const served = await opens(conv.id, 'limit=30');
    expect(served).toHaveLength(30);
    expect(await armed(conv.id)).toEqual(ids.slice(50));
  });

  it('remonter le fil arme la page suivante, que l’accusé avait déjà comptée reçue', async () => {
    const { conv, ids } = await unreadThread(80);
    await opens(conv.id, 'limit=30');
    const older = await opens(conv.id, `limit=20&before=${ids[50]}`);
    expect(older).toHaveLength(20);
    expect(await armed(conv.id)).toEqual(ids.slice(30));
  });

  it('un accusé qui NOMME un message l’arme, déjà compté reçu ou non', async () => {
    const { conv, b, ids } = await unreadThread(5);
    await receipts().markMessagesAsReceived(b.id, conv.id);
    await receipts().markMessagesAsReceived(b.id, conv.id, ids[2], { messageIds: [ids[2]] });
    expect(await armed(conv.id)).toEqual([ids[2]]);
  });

  it('deux messages livrés en direct dans le désordre partent tous les deux, et rien d’autre du fil', async () => {
    const { bob, alice, conv, a, ids } = await unreadThread(3);
    const live = await Promise.all([0, 1].map((n) =>
      message(prisma, conv.id, a.id, { content: `direct ${n}`, ...awaiting(ONE_MINUTE, fromNow(n)) })));
    const deps = {
      io: silentRoom, prisma, connectedUsers: new Map([[bob.id, { id: bob.id }]]),
      readStatusService: receipts(), privacyPreferencesService: new PrivacyPreferencesService(prisma as never),
    };
    const [first, second] = live;
    await autoDeliverToOnlineRecipients(deps as never, second, conv.id);
    // Le chemin socket nomme l'auteur par son COMPTE, le chemin REST par son participant.
    await autoDeliverToOnlineRecipients(deps as never, { ...first, senderId: alice.id }, conv.id);
    expect((await armed(conv.id)).sort()).toEqual(live.map(({ id }) => id).sort());
    expect(await prisma.messageStatusEntry.count({ where: { messageId: { in: ids } } })).toBe(3);
  });

  it('un accusé tardif ne grave rien sur un message échu', async () => {
    const { conv, a, b } = await unreadThread(0);
    const lapsed = await message(prisma, conv.id, a.id, {
      createdAt: fromNow(-HOUR), lifetimeSeconds: ONE_MINUTE, lifetimeStartedAt: fromNow(-HOUR), lifetimeEndsAt: fromNow(-59 * MINUTE),
    });
    const alive = await message(prisma, conv.id, a.id, awaiting(ONE_MINUTE, fromNow(-HOUR)));
    await receipts().markMessagesAsReceived(b.id, conv.id, alive.id, { messageIds: [lapsed.id, alive.id] });
    expect((await prisma.messageStatusEntry.findMany({ select: { messageId: true } })).map(({ messageId }) => messageId)).toEqual([alive.id]);
  });

  it('la réception et le balayage simultanés : ni message perdu, ni échéance rouverte', async () => {
    const { conv, b, ids } = await unreadThread(20);
    const [lapsed, waiting] = [ids.slice(0, 10), ids.slice(10)];
    await prisma.message.updateMany({ where: { id: { in: lapsed } }, data: { lifetimeStartedAt: fromNow(-10 * MINUTE), lifetimeEndsAt: fromNow(-9 * MINUTE) } });
    const sweep = () => new MessageLifetimeSweepService(prisma as never).sweep(undefined);
    await Promise.all([sweep(), receipts().markMessagesAsReceived(b.id, conv.id, ids[19], { messageIds: ids }), sweep()]);
    const rows = await prisma.message.findMany({ where: { id: { in: ids } }, select: { id: true, deletedAt: true, lifetimeEndsAt: true } });
    const stateOf = (some: readonly string[]) => rows.filter(({ id }) => some.includes(id))
      .map((row) => ({ silenced: row.deletedAt !== null, over: (row.lifetimeEndsAt as Date).getTime() <= Date.now() }));
    expect(stateOf(lapsed)).toEqual(lapsed.map(() => ({ silenced: true, over: true })));
    expect(stateOf(waiting)).toEqual(waiting.map(() => ({ silenced: false, over: false })));
  });
});
