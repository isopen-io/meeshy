/**
 * @jest-environment node
 *
 * #26466 — le blocage ne concerne qu'un tête-à-tête : un groupe ne fait plus lire ses membres avant d'accepter un
 * message, sur REST comme au socket. Les verdicts, eux, sont ceux d'avant : la table ci-dessous passait déjà.
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { type FastifyRequest } from 'fastify';

const mockCache = new Map<string, string>();
jest.mock('../../../services/CacheStore', () => ({
  ...(jest.requireActual('../../../services/CacheStore') as Record<string, unknown>),
  getCacheStore: () => ({
    get: async (key: string) => mockCache.get(key) ?? null,
    set: async (key: string, value: string) => void mockCache.set(key, value),
  }),
}));

import { registerSendMessageRoute } from '../../../routes/conversations/messages-send';
import { isDirectMessageBlocked } from '../../../utils/direct-message-block';

const SENDER = '507f1f77bcf86cd799439001';
const OTHER = '507f1f77bcf86cd799439002';
const CONV = '507f1f77bcf86cd7994390aa';

type World = { readonly type: string | null; readonly members?: ReadonlyArray<string | null>; readonly blocked?: boolean };
type ConversationArgs = { readonly select?: { readonly type?: boolean; readonly participants?: unknown } };

function world({ type, members = [SENDER, OTHER], blocked = false }: World) {
  const conversationReads: ConversationArgs[] = [];
  const prisma = {
    conversation: {
      findUnique: jest.fn(async (args: ConversationArgs) => {
        conversationReads.push(args);
        if (type === null) return null;
        return { ...(args.select?.type ? { type } : {}), ...(args.select?.participants ? { participants: members.map((userId) => ({ userId })) } : {}) };
      }),
      findFirst: jest.fn(async () => ({ id: CONV })),
    },
    participant: { findFirst: jest.fn(async () => ({ id: 'p1' })), findMany: jest.fn(async () => members.map((userId) => ({ userId }))) },
    user: { findFirst: jest.fn(async () => (blocked ? { id: OTHER } : null)) },
  };
  const memberReads = () => conversationReads.filter((args) => args.select?.participants).length + prisma.participant.findMany.mock.calls.length;
  return { prisma, memberReads };
}

async function sendByRest(prisma: unknown): Promise<{ readonly status: number; readonly refused: boolean }> {
  const handleMessage = jest.fn(async () => ({ success: false, error: 'stop', data: null }));
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  const auth = async (request: FastifyRequest) => {
    (request as unknown as { authContext: unknown }).authContext = { type: 'registered', isAuthenticated: true, isAnonymous: false, userId: SENDER, registeredUser: { id: SENDER }, hasFullAccess: true };
  };
  registerSendMessageRoute(app as never, prisma as never, auth as never, () => ({ handleMessage }) as never, null as never);
  const response = await app.inject({ method: 'POST', url: `/conversations/${CONV}/messages`, payload: { content: 'Bonjour' } });
  await app.close();
  return { status: response.statusCode, refused: handleMessage.mock.calls.length === 0 };
}

beforeEach(() => mockCache.clear());

describe('le contrôle de blocage d’un envoi (#26466)', () => {
  it.each(['group', 'public', 'global', 'broadcast'])('ne lit aucun membre d’une conversation « %s »', async (type) => {
    const socket = world({ type, blocked: true });
    expect(await isDirectMessageBlocked(socket.prisma as never, CONV, SENDER)).toBe(false);
    expect(socket.memberReads()).toBe(0);

    const rest = world({ type, blocked: true });
    expect((await sendByRest(rest.prisma)).refused).toBe(false);
    expect(rest.memberReads()).toBe(0);
  });

  it.each<[string, World, boolean]>([
    ['un tête-à-tête bloqué', { type: 'direct', blocked: true }, true],
    ['un tête-à-tête hérité « dm » bloqué', { type: 'dm', blocked: true }, true],
    ['un tête-à-tête sans blocage', { type: 'direct' }, false],
    ['un tête-à-tête avec un invité sans compte', { type: 'direct', members: [SENDER, null], blocked: true }, false],
    ['un tête-à-tête dont l’autre est parti', { type: 'direct', members: [SENDER], blocked: true }, false],
    ['une conversation introuvable', { type: null, blocked: true }, false],
  ])('%s : même verdict sur REST et au socket', async (_name, given, refused) => {
    expect(await isDirectMessageBlocked(world(given).prisma as never, CONV, SENDER)).toBe(refused);
    expect(await sendByRest(world(given).prisma)).toEqual({ status: refused ? 403 : 400, refused });
  });

  it('REST juge un blocage tout juste posé, sans attendre la fin du verdict gardé', async () => {
    await isDirectMessageBlocked(world({ type: 'direct' }).prisma as never, CONV, SENDER);
    expect((await sendByRest(world({ type: 'direct', blocked: true }).prisma)).refused).toBe(true);
  });
});
