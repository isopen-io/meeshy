/** @jest-environment node */
/**
 * `POST /reports` et ses messages joints, `GET /reports/capabilities` (#26336,
 * #19351) : la vraie route, un MongoDB et un disque réels. Un signalement part
 * toujours, avec ou sans ses pièces, et l'accusé dit combien il en tient.
 */
import Fastify, { type FastifyInstance } from 'fastify';
import { REPORT_PERIODS_SECONDS } from '@meeshy/shared/utils/lapsed-message-retention';
import { reportCreationRoutes } from '../../../routes/reports';
import { openCopy } from '../../../services/evidence/messageVault';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { aConversation, aMember, aMessage, anAccount, fromNow, HOUR, type World } from '../message-lifetime/mongo-world';
import { aDepot, layVaultIndexes, type Depot } from './evidence-world';

jest.setTimeout(120_000);

const [DAY_S] = REPORT_PERIODS_SECONDS;

describeWithMongod('signaler avec des messages joints', () => {
  let mongo: ReplicaSet;
  let prisma: World;
  let depot: Depot;
  let app: FastifyInstance;
  let caller: Record<string, unknown>;
  const before = process.env.REPORT_EVIDENCE_ENABLED;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('report_route'));
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });
  beforeEach(async () => {
    await prisma.$runCommandRaw({ dropDatabase: 1 });
    await layVaultIndexes(prisma);
    depot = await aDepot();
    process.env.REPORT_EVIDENCE_ENABLED = 'true';
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('authenticate', async (request: { authContext?: unknown }) => { request.authContext = caller; });
    app.decorate('prisma', prisma as never);
    await app.register(reportCreationRoutes, { prefix: '/reports' });
  });
  afterEach(async () => {
    if (before === undefined) delete process.env.REPORT_EVIDENCE_ENABLED;
    else process.env.REPORT_EVIDENCE_ENABLED = before;
    await app.close();
    await depot.discard();
  });

  const aThread = async (guest = false) => {
    const [reader, harasser] = await Promise.all([anAccount(prisma), anAccount(prisma)]);
    const conversation = await aConversation(prisma);
    const author = await aMember(prisma, conversation.id, harasser.id);
    const seat = await aMember(prisma, conversation.id, guest ? null : reader.id);
    caller = guest
      ? { isAuthenticated: true, isAnonymous: true, userId: seat.id, participantId: seat.id, anonymousUser: { id: seat.id, username: 'invité' } }
      : { isAuthenticated: true, isAnonymous: false, userId: reader.id, registeredUser: { id: reader.id, role: 'USER', username: reader.username } };
    const says = (content: string) => aMessage(prisma, conversation.id, author.id, { content, createdAt: fromNow(-HOUR) });
    return { conversation, harasser, says };
  };

  const report = async (body: Record<string, unknown>) => {
    const answer = await app.inject({ method: 'POST', url: '/reports', payload: { reportType: 'harassment', ...body } });
    return { status: answer.statusCode, data: answer.json().data };
  };
  const capabilities = async () => {
    const answer = await app.inject({ method: 'GET', url: '/reports/capabilities' });
    return { status: answer.statusCode, body: answer.json() };
  };
  const copies = () => prisma.sealedMessageCopy.count();

  it.each([['un membre', false], ['un invité', true]])('%s joint ce qu’il a choisi : l’accusé dit combien, le coffre les tient', async (_who, guest) => {
    const { conversation, harasser, says } = await aThread(guest);
    const [first, second] = [await says('je sais où tu habites'), await says('réponds')];

    const chosen = await report({ reportedType: 'user', reportedEntityId: harasser.id, attachedMessageIds: [first.id.toUpperCase()] });
    expect(chosen).toEqual({ status: 201, data: expect.objectContaining({ status: 'pending', attachedMessages: 1 }) });
    const recent = await report({ reportedType: 'conversation', reportedEntityId: conversation.id, attachedPeriod: { conversationId: conversation.id, seconds: DAY_S } });
    expect(recent.data.attachedMessages).toBe(2);
    const onMessage = await report({ reportedType: 'message', reportedEntityId: second.id.toUpperCase() });
    expect(onMessage.data.attachedMessages).toBe(1);

    expect((await prisma.sealedMessageCopy.findMany({ where: { reportId: chosen.data.id } })).map((copy) => openCopy(copy).content)).toEqual(['je sais où tu habites']);
    expect(await prisma.report.count({ where: { reportedEntityId: second.id } })).toBe(1);
  });

  it('réglage éteint : le signalement part, rien n’est gardé, et l’application sait ne rien proposer', async () => {
    process.env.REPORT_EVIDENCE_ENABLED = 'false';
    const { says } = await aThread();
    const threat = await says('je sais où tu habites');

    expect(await report({ reportedType: 'message', reportedEntityId: threat.id, attachedMessageIds: [threat.id] })).toEqual({ status: 201, data: expect.objectContaining({ attachedMessages: 0 }) });
    expect(await copies()).toBe(0);
    expect(await capabilities()).toEqual({ status: 200, body: { success: true, data: { attachedMessages: null } } });
  });

  it('coffre indisponible : le signalement part quand même', async () => {
    const { says } = await aThread();
    const threat = await says('je sais où tu habites');
    delete process.env.SECRETS_AT_REST_KEY;

    expect(await report({ reportedType: 'message', reportedEntityId: threat.id })).toEqual({ status: 201, data: expect.objectContaining({ attachedMessages: 0 }) });
    expect(await prisma.report.count()).toBe(1);
  });

  it.each([
    ['trop de messages', { attachedMessageIds: Array.from({ length: 51 }, () => 'a'.repeat(24)) }],
    ['un identifiant malformé', { attachedMessageIds: ['m1'] }],
    ['une période qui n’existe pas', { attachedPeriod: { conversationId: 'a'.repeat(24), seconds: 3 * DAY_S } }],
    ['un texte recopié vide', { declaredMessages: [{ messageId: 'a'.repeat(24), text: '   ' }] }],
    ['un texte recopié trop long', { declaredMessages: [{ messageId: 'a'.repeat(24), text: 'x'.repeat(10_001) }] }],
  ])('%s : 400, et aucun signalement', async (_what, attachments) => {
    const { harasser } = await aThread();
    expect((await report({ reportedType: 'user', reportedEntityId: harasser.id, ...attachments })).status).toBe(400);
    expect(await prisma.report.count()).toBe(0);
  });

  it.each([['un membre', false], ['un invité', true]])('%s apprend ce qui peut se joindre', async (_who, guest) => {
    await aThread(guest);
    expect(await capabilities()).toEqual({
      status: 200,
      body: { success: true, data: { attachedMessages: { max: 50, periods: [...REPORT_PERIODS_SECONDS] } } },
    });
  });
});
