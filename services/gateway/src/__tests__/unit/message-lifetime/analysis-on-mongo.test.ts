/**
 * #26374 — ce qui reste lisible de l'analyse d'une conversation à durée de vie :
 * routes réelles, sérialiseur réel, MongoDB réel.
 *
 * Une analyse raconte les messages. Rangée, elle leur survivait : un membre
 * arrivé après leur échéance y lisait ce que plus personne ne reçoit.
 *
 * @jest-environment node
 */
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';

const kept = new Map<string, string>();
const cache = {
  get: async (key: string) => kept.get(key) ?? null,
  set: async (key: string, value: string) => { kept.set(key, value); },
  del: async (key: string) => { kept.delete(key); },
};
jest.mock('../../../services/CacheStore', () => ({
  ...(jest.requireActual('../../../services/CacheStore') as object),
  getCacheStore: () => cache,
}));

import { registerAgentConfigsRoutes } from '../../../routes/admin/agent-configs';
import { registerConversationAnalysisRoute } from '../../../routes/conversations/core-detail';
import { MessageLifetimeSweepService } from '../../../services/MessageLifetimeSweepService';
import { forgetConversationAnalysis } from '../../../services/conversations/conversationAnalysis';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { aConversation, aMember, aMessage, anAccount, lapsed, type World } from './mongo-world';

jest.setTimeout(120_000);

const SECRET = 'démissionne';

describeWithMongod('l’analyse d’une conversation dont les messages ont une durée de vie', () => {
  let mongo: ReplicaSet;
  let prisma: World;
  let app: FastifyInstance;
  let viewer: { id: string; role: string };

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('lifetime_analysis'));
    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    const authenticate = async (request: FastifyRequest) => {
      (request as unknown as Record<string, unknown>).authContext = {
        userId: viewer.id, type: 'registered', isAuthenticated: true, isAnonymous: false, hasFullAccess: true, registeredUser: viewer,
      };
    };
    app.decorate('prisma', prisma as never);
    app.decorate('authenticate', authenticate as never);
    registerConversationAnalysisRoute(app, prisma as never, authenticate);
    await app.register(async (scope) => {
      registerAgentConfigsRoutes(scope, { agentClient: null, broadcastInvalidation: async () => undefined, notifyAdminDashboards: () => undefined } as never);
    }, { prefix: '/admin/agent' });
    await app.ready();
  });
  beforeEach(async () => {
    kept.clear();
    await prisma.$runCommandRaw({ dropDatabase: 1 });
  });
  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  const read = async (url: string) => {
    const response = await app.inject({ method: 'GET', url });
    return { status: response.statusCode, text: response.body, data: JSON.parse(response.body).data };
  };

  /** Un groupe que l'assistant a analysé ; Chloé n'y entre qu'après l'échéance du message d'Alice. */
  const analysedGroup = async (messageLifetimeSeconds: number | null) => {
    const [alice, chloe] = [await anAccount(prisma), await anAccount(prisma)];
    const conversation = await aConversation(prisma, { messageLifetimeSeconds });
    const sender = await aMember(prisma, conversation.id, alice.id);
    const message = await aMessage(prisma, conversation.id, sender.id, { ...(messageLifetimeSeconds ? lapsed() : {}), content: `je ${SECRET} lundi` });
    await prisma.agentConfig.create({ data: { conversationId: conversation.id, enabled: true, configuredBy: alice.id } as never });
    await prisma.agentConversationSummary.create({
      data: {
        conversationId: conversation.id, summary: `Alice annonce qu’elle ${SECRET} lundi.`, currentTopics: ['démission'], overallTone: 'grave',
        lastMessageId: message.id, messageCount: 1,
      } as never,
    });
    await prisma.agentAnalysisSnapshot.create({
      data: {
        conversationId: conversation.id, snapshotDate: new Date(), overallTone: 'grave', topTopics: ['démission'], messageCountAtSnapshot: 1, participantSnapshots: [],
      } as never,
    });
    await prisma.agentUserRole.create({
      data: {
        conversationId: conversation.id, userId: alice.id, origin: 'observed', personaSummary: `${SECRET} bientôt`,
        tone: 'grave', vocabularyLevel: 'courant', typicalLength: 'court', emojiUsage: 'jamais', relationshipMap: {},
      } as never,
    });
    kept.set(`agent:summary:${conversation.id}`, `Alice ${SECRET}.`);
    kept.set(`agent:profiles:${conversation.id}`, JSON.stringify({ [alice.id]: { catchphrases: [SECRET] } }));
    await new MessageLifetimeSweepService(prisma as never, { resolveManager: () => null }).sweep(undefined);
    await aMember(prisma, conversation.id, chloe.id, { joinedAt: new Date() });
    viewer = { id: chloe.id, role: 'USER' };
    return conversation.id;
  };
  const asAdmin = async () => { viewer = { id: (await anAccount(prisma, { role: 'ADMIN' })).id, role: 'ADMIN' }; };

  it('sans durée de vie, un membre la lit', async () => {
    const { status, data } = await read(`/conversations/${await analysedGroup(null)}/analysis`);
    expect(status).toBe(200);
    expect(data.summary.text).toContain(SECRET);
    expect([data.participantProfiles.length, data.history.length]).toEqual([1, 1]);
  });

  it('avec une durée de vie, elle est vide : ni résumé, ni profil, ni historique', async () => {
    const conversationId = await analysedGroup(3600);
    const { status, data } = await read(`/conversations/${conversationId}/analysis`);
    expect(status).toBe(200);
    expect(data).toEqual({ conversationId, summary: null, participantProfiles: [], history: [] });
  });

  it('la console d’administration n’en lit pas davantage', async () => {
    const conversationId = await analysedGroup(3600);
    await asAdmin();
    expect((await read(`/admin/agent/configs/${conversationId}/summary`)).status).toBe(404);
    const live = await read(`/admin/agent/configs/${conversationId}/live`);
    expect(live.status).toBe(200);
    expect(live.data).toEqual(expect.objectContaining({ summary: '', summaryRecord: null, toneProfiles: {} }));
    expect(live.text).not.toMatch(/démission/);
  });

  it('sans durée de vie, la console la lit', async () => {
    const conversationId = await analysedGroup(null);
    await asAdmin();
    expect((await read(`/admin/agent/configs/${conversationId}/summary`)).data.summary).toContain(SECRET);
    expect((await read(`/admin/agent/configs/${conversationId}/live`)).data.summary).toContain(SECRET);
  });

  it('l’effacement vide la base et le cache de cette conversation, et d’elle seule', async () => {
    const [conversationId, neighbour] = [await analysedGroup(null), await analysedGroup(null)];
    await forgetConversationAnalysis(prisma as never, conversationId);
    const rows = async (id: string) => [
      await prisma.agentConversationSummary.count({ where: { conversationId: id } }),
      await prisma.agentAnalysisSnapshot.count({ where: { conversationId: id } }),
      [...kept.keys()].filter((key) => key.endsWith(id)).length,
    ];
    expect(await rows(conversationId)).toEqual([0, 0, 0]);
    expect(await rows(neighbour)).toEqual([1, 1, 2]);
  });
});
