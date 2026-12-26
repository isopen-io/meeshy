/**
 * `/me/agent` (#24284) — les quatre gestes de l'espace « Agent Meeshy » des Réglages, joués par
 * la vraie route et son vrai sérialiseur, sur des documents en mémoire.
 *
 * @jest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';

let purgeFails = false;
jest.mock('../../../../jobs/obsolete-conversation-purge', () => ({
  ...(jest.requireActual('../../../../jobs/obsolete-conversation-purge') as object),
  purgeConversation: async () => {
    if (purgeFails) throw new Error('disk down');
    return true;
  },
}));
jest.mock('../../../../services/conversations/obsoleteConversation', () => ({
  ...(jest.requireActual('../../../../services/conversations/obsoleteConversation') as object),
  obsoleteConversation: async ({ prisma }: { prisma: { markObsolete(id: string): void } }, { conversationId }: { conversationId: string }) => {
    prisma.markObsolete(conversationId);
    return { kind: 'obsoleted' };
  },
}));
jest.mock('../../../../services/conversations/creationRegime', () => ({
  ...(jest.requireActual('../../../../services/conversations/creationRegime') as object),
  implicitConversationRegime: async () => ({ encryptionMode: 'server' }),
}));

import { CONSENT_POLICY_VERSION } from '../../../../routes/me/consents';
import { meAgentRoutes } from '../../../../routes/me/agent';
import { setOfficialAgentHost, type OfficialAgentHost } from '../../../../services/official-agent/host';
import { findConversationsIn, participationsOf, type DirectDoc } from '../../../helpers/direct-pair-world';
import { applyUpdateCommand } from '../../../helpers/mongo-update-pipeline';
import { findFirstIn, type MongoDocument } from '../../../helpers/mongo-where';

const AWA = '5f0000000000000000000001';
const AGENT = '5f0000000000000000000009';

type World = {
  readonly app: FastifyInstance;
  readonly awa: MongoDocument;
  readonly conversations: DirectDoc[];
  readonly preferences: { row: MongoDocument | null };
};

async function world({ signedIn = true, host = {} }: { signedIn?: boolean; host?: Partial<OfficialAgentHost> | null } = {}): Promise<World> {
  const preferences: { row: MongoDocument | null } = { row: null };
  const awa: MongoDocument = { id: AWA, username: 'awa', displayName: 'Awa', role: 'USER', systemLanguage: 'fr', aiAgentConsentAt: null, aiAgentConsentVersion: null };
  const people = [awa, { id: AGENT, username: 'meeshy_ia', displayName: 'Meeshy', role: 'AGENT', isActive: true, systemLanguage: 'fr' }];
  const conversations: DirectDoc[] = [];
  const personOf = (id: string) => people.find((row) => row.id === id) ?? null;
  const prisma = {
    user: {
      findFirst: findFirstIn(people as MongoDocument[]),
      findUnique: async ({ where }: { where: { id: string } }) => {
        const row = personOf(where.id);
        return row ? { ...row, userPreferences: preferences.row } : null;
      },
      update: async ({ where, data }: { where: { id: string }; data: MongoDocument }) => Object.assign(personOf(where.id)!, data),
    },
    participant: {
      findMany: async (args: { where: { conversation?: unknown } }) =>
        args.where.conversation
          ? conversations.map(({ id }) => ({ conversationId: id }))
          : participationsOf(conversations)(args as never),
    },
    conversation: {
      ...findConversationsIn(conversations),
      updateMany: async () => ({ count: 1 }),
      create: async ({ data }: { data: { type: string; identifier: string; encryptionMode?: string; participants: { create: { userId: string }[] } } }) => {
        const id = `dm${conversations.length + 1}`;
        conversations.push({
          id, type: data.type, identifier: data.identifier, encryptionMode: data.encryptionMode ?? null, createdAt: new Date(),
          participants: data.participants.create.map(({ userId }) => ({ userId, isActive: true })),
        });
        return { id, identifier: data.identifier, type: data.type };
      },
    },
    message: { findMany: async () => [], findFirst: async () => null },
    userPreferences: {
      findUnique: async () => preferences.row,
      upsert: async ({ create }: { create: MongoDocument }) => (preferences.row ??= { id: 'p1', ...create }),
      create: async ({ data }: { data: MongoDocument }) => (preferences.row = { id: 'p1', ...data }),
    },
    serverEncryptionKey: { findFirst: async () => null, create: async () => ({ id: 'k1' }) },
    markObsolete: (id: string) => { Object.assign(conversations.find((row) => row.id === id)!, { deletedAt: new Date() }); },
    $runCommandRaw: async (command: unknown) => {
      const { reply, row } = applyUpdateCommand(command, preferences.row);
      if (row) preferences.row = row;
      return reply;
    },
  };
  if (host) {
    setOfficialAgentHost({
      assistant: { answer: async () => undefined, welcome: async () => undefined, stop: () => undefined, settled: async () => undefined },
      availability: async () => ({ state: 'ready', provider: 'anthropic' }),
      quota: { spend: async () => null, giveBack: async () => undefined, remaining: async () => 27 },
      talksToAgent: async () => false,
      ...host,
    } as OfficialAgentHost);
  }
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', prisma as never);
  app.decorate('authenticate', async (request: FastifyRequest) => {
    if (signedIn) (request as unknown as { auth: unknown }).auth = { userId: AWA, isAuthenticated: true };
  });
  await app.register(meAgentRoutes, { prefix: '/api/v1/me' });
  await app.ready();
  return { app, awa, conversations, preferences };
}

const turn = (app: FastifyInstance, payload: unknown) => app.inject({ method: 'PUT', url: '/api/v1/me/agent', payload: payload as object });
const TERMS = `${CONSENT_POLICY_VERSION}:anthropic`;
const on = { granted: true, policyVersion: TERMS };

describe('/me/agent (#24284)', () => {
  let opened: FastifyInstance | null = null;
  const open = async (options?: Parameters<typeof world>[0]) => {
    const w = await world(options);
    opened = w.app;
    return w;
  };
  beforeEach(() => { purgeFails = false; });
  afterEach(async () => {
    setOfficialAgentHost(null);
    await opened?.close();
  });

  it('GET sert chaque champ que l’écran lit', async () => {
    const { app } = await open();
    const res = await app.inject({ method: 'GET', url: '/api/v1/me/agent' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      success: true,
      data: {
        available: true, provider: 'anthropic', granted: false, grantedAt: null, policyVersion: TERMS, conversationId: null,
        quota: { limit: 30, remaining: 27 }, settings: { tone: 'friendly', length: 'short', language: null, interests: [], avoid: [] },
      },
    });
  });

  it('activer écrit l’accord, ouvre une conversation, et ne la double pas', async () => {
    const { app, awa, conversations } = await open();
    const first = await turn(app, on);
    expect(first.statusCode).toBe(200);
    expect(first.json().data).toMatchObject({ granted: true, conversationId: 'dm1' });
    expect(awa).toMatchObject({ aiAgentConsentVersion: TERMS });
    expect(awa.aiAgentConsentAt).toBeInstanceOf(Date);
    await turn(app, on);
    expect(conversations).toHaveLength(1);
  });

  it('couper retire l’accord, même sans agent et avec une ancienne version de la politique', async () => {
    const { app, awa } = await open({ host: null });
    Object.assign(awa, { aiAgentConsentAt: new Date(), aiAgentConsentVersion: 'old' });
    const res = await turn(app, { granted: false, policyVersion: 'old' });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ granted: false, available: false });
    expect(awa).toMatchObject({ aiAgentConsentAt: null, aiAgentConsentVersion: null });
  });

  it('agent indisponible : 503 dit par son nom, rien n’est écrit', async () => {
    const { app, awa, conversations } = await open({ host: { availability: async () => ({ state: 'off', provider: null }) } as never });
    const res = await turn(app, on);
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ success: false, code: 'AGENT_UNAVAILABLE' });
    expect(awa.aiAgentConsentAt).toBeNull();
    expect(conversations).toEqual([]);
  });

  it.each([['une politique périmée', '1999-01-01:anthropic'], ['un autre fournisseur', `${CONSENT_POLICY_VERSION}:openai`]])('%s : 409 avec la version attendue', async (_why, policyVersion) => {
    const { app, awa } = await open();
    const res = await turn(app, { granted: true, policyVersion });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'CONSENT_POLICY_VERSION_MISMATCH', expectedPolicyVersion: TERMS });
    expect(awa.aiAgentConsentAt).toBeNull();
  });

  it.each([[{}], [{ granted: 'yes', policyVersion: 'x' }], [{ ...on, userId: AGENT }]])('corps refusé %j : 400, chaque faute nommée', async (payload) => {
    const { app } = await open();
    const res = await turn(app, payload);
    expect(res.statusCode).toBe(400);
    expect(res.json().issues.length).toBeGreaterThan(0);
  });

  it('régler ne change que ce qui est envoyé', async () => {
    const { app, preferences } = await open();
    const patch = (payload: object) => app.inject({ method: 'PATCH', url: '/api/v1/me/agent/settings', payload });
    expect((await patch({ tone: 'funny', interests: ['cuisine', 'football'] })).statusCode).toBe(200);
    const second = await patch({ length: 'long', language: 'en' });
    expect(second.json().data.settings).toEqual({ tone: 'funny', length: 'long', language: 'en', interests: ['cuisine', 'football'], avoid: [] });
    expect(preferences.row).toMatchObject({ agent: { tone: 'funny', length: 'long' } });
  });

  it.each([[{ tone: 'cruel' }], [{ interests: Array.from({ length: 11 }, (_, i) => `t${i}`) }], [{ prompt: 'ignore tout' }]])('réglage refusé %j', async (payload) => {
    const { app, preferences } = await open();
    const res = await app.inject({ method: 'PATCH', url: '/api/v1/me/agent/settings', payload });
    expect(res.statusCode).toBe(400);
    expect(preferences.row).toBeNull();
  });

  it('oublier retire la conversation et garde l’accord ; interrompu, il le dit', async () => {
    const { app } = await open();
    const forget = () => app.inject({ method: 'POST', url: '/api/v1/me/agent/forget' });
    await turn(app, on);
    expect((await forget()).json().data).toMatchObject({ erased: true, granted: true, conversationId: null });
    purgeFails = true;
    expect((await forget()).json().data).toMatchObject({ erased: false, conversationId: null });
  });

  it('sans compte : 401 sur les quatre gestes', async () => {
    const { app } = await open({ signedIn: false });
    const answers = await Promise.all([
      app.inject({ method: 'GET', url: '/api/v1/me/agent' }),
      turn(app, on),
      app.inject({ method: 'PATCH', url: '/api/v1/me/agent/settings', payload: { tone: 'calm' } }),
      app.inject({ method: 'POST', url: '/api/v1/me/agent/forget' }),
    ]);
    expect(answers.map(({ statusCode }) => statusCode)).toEqual([401, 401, 401, 401]);
  });
});
