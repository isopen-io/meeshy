/**
 * #26334 — `PUT|PATCH /conversations/:id` règle la durée de vie des messages :
 * administrateur en groupe, les DEUX membres en directe, jamais la globale. Le
 * changement s'annonce (`conversation:updated`) et une ligne du fil le nomme.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { type FastifyRequest } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';

const ME = '507f1f77bcf86cd799439001';
const PEER = '507f1f77bcf86cd799439002';
const CONV_ID = '507f1f77bcf86cd7994390bb';
const HOUR = 3600;

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: jest.fn(() => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() })) },
}));
jest.mock('../../../../utils/conversation-id-cache', () => ({
  resolveConversationId: jest.fn<any>().mockResolvedValue('507f1f77bcf86cd7994390bb'),
  invalidateConversationIdCache: jest.fn(),
}));
jest.mock('../../../../services/PresenceVisibilityService', () => ({
  getPresenceVisibilityService: () => ({ resolveForTargets: jest.fn<any>(async () => new Map()) }),
}));

const cacheDel = jest.fn<any>();
jest.mock('../../../../services/CacheStore', () => ({
  ...(jest.requireActual('../../../../services/CacheStore') as object),
  getCacheStore: () => ({ get: async () => null, set: async () => undefined, del: cacheDel }),
}));

import { systemEventFromMessage } from '../../../../routes/conversations/utils/last-message-nature';

type Case = {
  readonly type: string;
  readonly role: string | null;
  readonly before?: number | null;
  readonly platformRole?: string;
  readonly bannedAt?: Date | null;
  readonly blocked?: boolean;
  /** La dernière ligne du fil. */
  readonly lastLine?: Record<string, unknown>;
  /** L'effacement de l'analyse tombe en panne. */
  readonly analysisFails?: boolean;
};

const analysisErase = (c: Case) => jest.fn<any>(async () => {
  if (c.analysisFails) throw new Error('mongo');
  return { count: 1 };
});

async function change(payload: Record<string, unknown>, c: Case, method: 'PUT' | 'PATCH' = 'PUT') {
  const row = { type: c.type, title: 'Titre', avatar: null, messageLifetimeSeconds: c.before ?? null };
  const member = { id: 'p-me', userId: ME, role: c.role, displayName: 'Awa', isActive: true, bannedAt: c.bannedAt ?? null, conversation: row };
  const prisma = {
    participant: {
      findFirst: jest.fn<any>(async (args: any) => (args.where.userId === ME ? (c.role === null ? null : member) : { id: 'p-peer', userId: PEER })),
      findMany: jest.fn<any>(async () => [{ ...member, conversationId: CONV_ID }]),
    },
    user: { findFirst: jest.fn<any>(async () => (c.blocked ? { id: PEER } : null)) },
    conversation: {
      update: jest.fn<any>(async (args: any) => ({
        id: CONV_ID, ...row, ...args.data,
        participants: [{ id: 'p-me', userId: ME, isActive: true, bannedAt: null, user: { id: ME, username: 'awa' } }],
      })),
      findUnique: jest.fn<any>(async () => ({ ...row, messageLifetimeSeconds: payload.messageLifetimeSeconds ?? null })),
      count: jest.fn<any>(async () => 0),
    },
    message: {
      create: jest.fn<any>(async ({ data }: any) => ({ id: 'sys-1', createdAt: new Date(), ...data })),
      findMany: jest.fn<any>(async () => (c.lastLine ? [c.lastLine] : [])),
      findUnique: jest.fn<any>(async () => c.lastLine ?? null),
      update: jest.fn<any>(async ({ data }: any) => ({ ...c.lastLine, ...data })),
    },
    userMessageDeletion: { findMany: jest.fn<any>(async () => []) },
    conversationShareLink: { findMany: jest.fn<any>(async () => []) },
    agentConversationSummary: { deleteMany: analysisErase(c) },
    agentAnalysisSnapshot: { deleteMany: analysisErase(c) },
  };
  const queued: unknown[] = [];
  const emitted: Array<{ event: string; payload: any }> = [];
  const room = (): any => ({ to: room, emit: (event: string, data: unknown) => emitted.push({ event, payload: data }) });
  const app = Fastify({ logger: false });
  const auth = async (request: FastifyRequest) => {
    (request as unknown as Record<string, unknown>).authContext = {
      type: 'user', isAuthenticated: true, isAnonymous: false, userId: ME,
      registeredUser: { id: ME, role: c.platformRole ?? 'USER' }, hasFullAccess: true,
    };
  };
  (app as unknown as Record<string, unknown>).socketIOHandler = {
    getManager: () => ({
      getIO: () => ({ to: room }),
      broadcastMessage: async () => undefined,
      enqueueOfflineMessageMutation: async (params: unknown) => { queued.push(params); },
    }),
  };
  const { registerCoreRoutes } = await import('../../../../routes/conversations/core');
  registerCoreRoutes(app, prisma as unknown as PrismaClient, auth, auth);
  await app.ready();
  const res = await app.inject({ method, url: `/conversations/${CONV_ID}`, headers: { authorization: 'Bearer x' }, payload });
  await app.close();
  return {
    status: res.statusCode,
    body: res.json() as { code?: string; data?: { messageLifetimeSeconds?: number | null } },
    written: prisma.conversation.update.mock.calls.map((call: any) => call[0].data).find((data: any) => 'messageLifetimeSeconds' in data),
    updated: emitted.filter((e) => e.event === SERVER_EVENTS.CONVERSATION_UPDATED).map((e) => e.payload),
    notices: prisma.message.create.mock.calls.map((call: any) => call[0].data),
    rewritten: prisma.message.update.mock.calls.map((call: any) => call[0]),
    edited: emitted.filter((e) => e.event === SERVER_EVENTS.MESSAGE_EDITED).map((e) => e.payload),
    queued,
    /** Les conversations dont l'analyse rangée a été effacée : le résumé, les instantanés, le cache. */
    forgotten: {
      summaries: prisma.agentConversationSummary.deleteMany.mock.calls.map((call: any) => call[0].where.conversationId),
      snapshots: prisma.agentAnalysisSnapshot.deleteMany.mock.calls.map((call: any) => call[0].where.conversationId),
      cached: cacheDel.mock.calls.map((call: any) => call[0]).sort(),
    },
  };
}

describe('PUT|PATCH /conversations/:id — la durée de vie des messages (#26334)', () => {
  beforeEach(() => jest.clearAllMocks());

  it.each(['PUT', 'PATCH'] as const)('%s : un administrateur de groupe la règle, l’annonce et une ligne le nomme', async (method) => {
    const { status, body, written, updated, notices } = await change({ messageLifetimeSeconds: HOUR }, { type: 'group', role: 'admin' }, method);
    expect(status).toBe(200);
    expect(body.data?.messageLifetimeSeconds).toBe(HOUR);
    expect(written).toEqual({ messageLifetimeSeconds: HOUR });
    expect(updated[0]).toMatchObject({ conversationId: CONV_ID, messageLifetimeSeconds: HOUR, updatedBy: { id: ME } });
    expect(notices).toHaveLength(1);
    expect(systemEventFromMessage(notices[0])).toEqual({ key: 'system.message-lifetime', params: { actor: 'Awa', seconds: HOUR } });
    expect(notices[0].metadata).toEqual({ kind: 'message-lifetime', actor: { participantId: 'p-me', displayName: 'Awa' }, seconds: HOUR });
    expect(notices[0].content.replace(/\s/g, ' ')).toBe('Awa a réglé la durée de vie sur 1 h');
  });

  it('null la désactive, et la ligne le dit', async () => {
    const { status, written, updated, notices } = await change({ messageLifetimeSeconds: null }, { type: 'group', role: 'creator', before: HOUR });
    expect(status).toBe(200);
    expect(written).toEqual({ messageLifetimeSeconds: null });
    expect(updated[0]).toHaveProperty('messageLifetimeSeconds', null);
    expect(systemEventFromMessage(notices[0])?.params).toEqual({ actor: 'Awa', seconds: 0 });
    expect(notices[0].metadata).toMatchObject({ kind: 'message-lifetime', seconds: null });
    expect(notices[0].content).toBe('Awa a désactivé la durée de vie des messages');
  });

  it('réglée de nouveau dans la foulée, la ligne déjà écrite se met à jour au lieu d’en ajouter une', async () => {
    const actor = { participantId: 'p-me', displayName: 'Awa' };
    const lastLine = {
      id: 'sys-0', conversationId: CONV_ID, senderId: 'p-me', messageType: 'system', messageSource: 'system', createdAt: new Date(), userDeletions: [],
      metadata: { kind: 'message-lifetime', actor, seconds: HOUR },
    };
    const { status, notices, rewritten, edited, queued } = await change({ messageLifetimeSeconds: 2 * HOUR }, { type: 'group', role: 'admin', before: HOUR, lastLine });
    expect(status).toBe(200);
    expect(notices).toEqual([]);
    expect(rewritten).toEqual([expect.objectContaining({
      where: expect.objectContaining({ id: 'sys-0' }),
      data: expect.objectContaining({ metadata: { kind: 'message-lifetime', actor, seconds: 2 * HOUR }, lifetimeSeconds: 2 * HOUR }),
    })]);
    expect(edited).toEqual([expect.objectContaining({ id: 'sys-0', isEdited: false, lifetimeSeconds: 2 * HOUR })]);
    expect(queued).toEqual([expect.objectContaining({ eventType: 'edited', messageId: 'sys-0', actorUserId: ME })]);
  });

  it('une valeur réécrite à l’identique n’écrit aucune ligne', async () => {
    expect((await change({ messageLifetimeSeconds: HOUR }, { type: 'group', role: 'admin', before: HOUR })).notices).toEqual([]);
  });

  it.each(['creator', 'member'])('en directe, le %s la règle', async (role) => {
    const { status, notices } = await change({ messageLifetimeSeconds: HOUR }, { type: 'direct', role });
    expect(status).toBe(200);
    expect(notices).toHaveLength(1);
  });

  it.each([
    ['un simple membre de groupe', { type: 'group', role: 'member' }],
    ['un modérateur de groupe', { type: 'group', role: 'moderator' }],
    ['un étranger au groupe, même ADMIN de plateforme', { type: 'group', role: null, platformRole: 'ADMIN' }],
    ['un administrateur de groupe banni', { type: 'group', role: 'admin', bannedAt: new Date(0) }],
    ['un administrateur de plateforme banni du groupe', { type: 'group', role: 'member', platformRole: 'BIGBOSS', bannedAt: new Date(0) }],
    ['un pair banni d’une directe', { type: 'direct', role: 'member', bannedAt: new Date(0) }],
    ['un pair dont l’autre a bloqué le compte', { type: 'direct', role: 'member', blocked: true }],
  ] as ReadonlyArray<[string, Case]>)('%s est refusé (MESSAGE_LIFETIME_FORBIDDEN)', async (_who, c) => {
    const { status, body, written, notices } = await change({ messageLifetimeSeconds: HOUR }, c);
    expect(status).toBe(403);
    expect(body.code).toBe('MESSAGE_LIFETIME_FORBIDDEN');
    expect(written).toBeUndefined();
    expect(notices).toEqual([]);
  });

  it('le pair d’une directe n’y gagne AUCUN autre champ', async () => {
    const { status, written } = await change({ messageLifetimeSeconds: HOUR, title: 'à moi' }, { type: 'direct', role: 'member' });
    expect(status).toBe(403);
    expect(written).toBeUndefined();
  });

  it('la conversation globale n’en a pas (MESSAGE_LIFETIME_NOT_APPLICABLE)', async () => {
    const { status, body } = await change({ messageLifetimeSeconds: HOUR }, { type: 'global', role: 'admin' });
    expect(status).toBe(403);
    expect(body.code).toBe('MESSAGE_LIFETIME_NOT_APPLICABLE');
  });

  it.each([60, 5400, 86_400, 31_536_060, 157_680_000])('%p s : tout nombre entier de minutes, d’une minute à cinq ans, se règle', async (value) => {
    const { status, body, written, notices } = await change({ messageLifetimeSeconds: value }, { type: 'group', role: 'admin' });
    expect(status).toBe(200);
    expect(body.data?.messageLifetimeSeconds).toBe(value);
    expect(written).toEqual({ messageLifetimeSeconds: value });
    expect(notices[0].metadata).toMatchObject({ seconds: value });
  });

  it.each([0, 59, 61, 3601, 157_680_060, -60, 90.5, 'x'])('la valeur %p est refusée en 400, sans rien écrire', async (value) => {
    const { status, written, notices } = await change({ messageLifetimeSeconds: value }, { type: 'group', role: 'admin' });
    expect(status).toBe(400);
    expect(written).toBeUndefined();
    expect(notices).toEqual([]);
  });

  it.each([
    ['la poser', null, HOUR],
    ['la changer', HOUR, 2 * HOUR],
    ['la retirer', HOUR, null],
  ] as const)('%s efface l’analyse que l’assistant avait rangée (#26374)', async (_gesture, before, after) => {
    const { status, forgotten } = await change({ messageLifetimeSeconds: after }, { type: 'group', role: 'admin', before });
    expect(status).toBe(200);
    expect(forgotten).toEqual({ summaries: [CONV_ID], snapshots: [CONV_ID], cached: [`agent:profiles:${CONV_ID}`, `agent:summary:${CONV_ID}`] });
  });

  it('une valeur inchangée, ou un geste refusé, n’efface rien', async () => {
    const nothing = { summaries: [], snapshots: [], cached: [] };
    expect((await change({ messageLifetimeSeconds: HOUR }, { type: 'group', role: 'admin', before: HOUR })).forgotten).toEqual(nothing);
    expect((await change({ messageLifetimeSeconds: HOUR }, { type: 'group', role: 'member' })).forgotten).toEqual(nothing);
    expect((await change({ title: 'Autre titre' }, { type: 'group', role: 'admin', before: HOUR })).forgotten).toEqual(nothing);
  });

  it('un effacement qui échoue ne fait pas échouer le réglage, et la ligne du fil s’écrit', async () => {
    cacheDel.mockRejectedValueOnce(new Error('redis'));
    const { status, written, notices } = await change({ messageLifetimeSeconds: HOUR }, { type: 'group', role: 'admin', analysisFails: true });
    expect(status).toBe(200);
    expect(written).toEqual({ messageLifetimeSeconds: HOUR });
    expect(notices).toHaveLength(1);
  });
});
