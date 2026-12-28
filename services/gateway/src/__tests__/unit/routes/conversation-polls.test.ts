/**
 * #12638 — les routes du sondage : créer un message de type sondage, voter et
 * retirer son vote en membre actif seulement, lire les résultats ; refusé dans
 * une conversation chiffrée de bout en bout.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, afterEach } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';
import { memoryPollPrisma } from '../services/polls/pollMemoryPrisma';

const CONVERSATION_ID = '507f1f77bcf86cd799439077';
const MESSAGE_ID = '507f1f77bcf86cd799439088';
const ALICE_USER = '507f1f77bcf86cd799439011';
const ALICE = '507f1f77bcf86cd799439001';
const BOB_USER = '507f1f77bcf86cd799439012';
const BOB = '507f1f77bcf86cd799439002';
const STRANGER_USER = '507f1f77bcf86cd799439013';
const BANNED_USER = '507f1f77bcf86cd799439014';
const BANNED = '507f1f77bcf86cd799439004';

jest.mock('../../../utils/conversation-id-cache', () => ({
  resolveConversationId: async (_prisma: unknown, id: string) => (id === 'missing' ? null : '507f1f77bcf86cd799439077'),
}));
const blockedPairs = new Set<string>();
jest.mock('../../../utils/blocking', () => ({
  isBlockedBetween: async (_prisma: unknown, a: string, b: string) => blockedPairs.has([a, b].sort().join(':')),
}));

import { registerPollRoutes } from '../../../routes/conversations/polls';

type Emitted = { room: string; event: string; payload: unknown };

function buildApp(options: {
  /** #26064 — le bout en bout s'active PENDANT l'écriture du sondage. */
  readonly turnsEndToEnd?: boolean;
  /** #26064 — le régime ne se relit plus une fois le sondage écrit. */
  readonly regimeUnreadable?: boolean;
  /** #24284 — la conversation est effacée PENDANT l'écriture du sondage. */
  readonly erasedMeanwhile?: boolean;
  readonly encryptionMode?: string | null;
  readonly sendFails?: boolean;
  readonly replayOf?: string;
  readonly conversationType?: string;
  readonly replayedMessageWithdrawn?: boolean;
  readonly concurrentPollCreate?: boolean;
  readonly pollCreateFails?: boolean;
  readonly directMembers?: readonly (string | null)[];
} = {}) {
  const store = memoryPollPrisma();
  const conversationSelects: unknown[] = [];
  const members: Record<string, string> = { [ALICE_USER]: ALICE, [BOB_USER]: BOB };
  const prisma = {
    ...store.prisma,
    participant: {
      findFirst: async ({ where }: { where: { userId?: string; id?: string } }) => {
        const excludesBanned = JSON.stringify(where).includes('bannedAt');
        if (where.userId === BANNED_USER) return excludesBanned ? null : { id: BANNED };
        const id = where.userId ? members[where.userId] : undefined;
        return id ? { id } : null;
      },
      findMany: async () => [],
    },
    userMessageDeletion: { findMany: async () => [] },
    messageStatusEntry: { findMany: async () => [] },
    conversationShareLink: { findMany: async () => [], findUnique: async () => null },
    conversation: {
      findUnique: async (args: { select?: { participants?: { take?: number } } }) => {
        conversationSelects.push(args.select);
        if (options.regimeUnreadable && store.polls.length > 0) throw new Error('primary stepped down');
        const members = (options.directMembers ?? []).map((userId) => ({ userId }));
        const take = args.select?.participants?.take;
        return {
          type: options.conversationType ?? 'group',
          encryptionMode: options.turnsEndToEnd && store.polls.length > 0 ? 'e2ee' : options.encryptionMode ?? null,
          deletedAt: options.erasedMeanwhile && store.polls.length > 0 ? new Date('2026-12-26T10:00:00Z') : null,
          participants: take === undefined ? members : members.slice(0, take),
        };
      },
    },
    message: {
      ...store.prisma.message,
      findUnique: async () => ({ conversationId: CONVERSATION_ID, createdAt: new Date('2026-11-30T09:00:00Z'), deletedAt: options.replayedMessageWithdrawn ? new Date('2026-11-30T10:00:00Z') : null }),
      update: jest.fn(async (_args: unknown) => ({})),
      updateMany: jest.fn(async (_args: unknown) => ({ count: 1 })),
      delete: jest.fn(async (_args: unknown) => ({})),
    },
    poll: {
      ...store.prisma.poll,
      deleteMany: jest.fn(async () => { store.polls.splice(0); return { count: 1 }; }),
      create: async (args: Parameters<typeof store.prisma.poll.create>[0]) => {
        if (options.pollCreateFails) throw new Error('mongo blip');
        if (!options.concurrentPollCreate) return store.prisma.poll.create(args);
        await store.prisma.poll.create(args);
        throw Object.assign(new Error('Unique constraint failed on Poll.messageId'), { code: 'P2002' });
      },
    },
  };
  const handleMessage = jest.fn(async (request: Record<string, unknown>, _senderId?: string) =>
    options.sendFails
      ? { success: false, error: 'refused', code: 'WRITE_NOT_PERMITTED' }
      : options.replayOf
        ? { success: true, data: { id: MESSAGE_ID, conversationId: CONVERSATION_ID, messageType: options.replayOf, content: 'déjà envoyé', isDuplicate: true } }
        : { success: true, data: { id: MESSAGE_ID, conversationId: CONVERSATION_ID, messageType: request.messageType, content: request.content } },
  );
  const emitted: Emitted[] = [];
  const pollsAtBroadcast: number[] = [];
  const io = { to: (room: string) => ({ emit: (event: string, payload: unknown) => { emitted.push({ room, event, payload }); } }) };
  const socketIOHandler = {
    broadcastMessage: jest.fn(async () => { pollsAtBroadcast.push(store.polls.length); }),
    getManager: () => ({ getIO: () => io }),
  };
  const app: FastifyInstance = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  const participantAuth = async (request: { headers: Record<string, unknown>; authContext?: unknown }) => {
    const userId = String(request.headers['x-user'] ?? ALICE_USER);
    request.authContext = { isAuthenticated: true, isAnonymous: false, userId, type: 'user' };
  };
  registerPollRoutes(app, prisma as never, participantAuth as never, () => ({ handleMessage }) as never, socketIOHandler);
  return { app, store, handleMessage, emitted, socketIOHandler, pollsAtBroadcast, prisma, conversationSelects };
}

const create = (app: FastifyInstance, body: Record<string, unknown>, user = ALICE_USER) =>
  app.inject({ method: 'POST', url: `/conversations/${CONVERSATION_ID}/polls`, headers: { 'x-user': user }, payload: body });

const vote = (app: FastifyInstance, optionIds: readonly string[], user = BOB_USER) =>
  app.inject({ method: 'PUT', url: `/conversations/${CONVERSATION_ID}/messages/${MESSAGE_ID}/poll/vote`, headers: { 'x-user': user }, payload: { optionIds } });

const QUESTION = { question: 'On mange où ?', options: ['Pizza', 'Sushi'] };

const flush = () => new Promise((resolve) => setImmediate(resolve));

let open: FastifyInstance[] = [];
const track = <T extends { app: FastifyInstance }>(built: T): T => { open = [...open, built.app]; return built; };
afterEach(async () => { await Promise.all(open.map((app) => app.close())); open = []; });

describe('POST /conversations/:id/polls', () => {
  it('crée un message de type sondage dont le texte est la question, puis le sondage, puis diffuse', async () => {
    const { app, handleMessage, store, socketIOHandler, pollsAtBroadcast } = track(buildApp());
    const res = await create(app, QUESTION);
    await flush();
    expect(res.statusCode).toBe(201);
    expect(handleMessage).toHaveBeenCalledWith(expect.objectContaining({ messageType: 'poll', content: 'On mange où ?', conversationId: CONVERSATION_ID }), ALICE);
    expect(store.polls).toHaveLength(1);
    expect(store.polls[0]).toMatchObject({ messageId: MESSAGE_ID, creatorParticipantId: ALICE });
    expect(socketIOHandler.broadcastMessage).toHaveBeenCalledTimes(1);
    expect(pollsAtBroadcast).toEqual([1]);
    const body = res.json();
    expect(body.data.poll.options.map((option: { id: string }) => option.id)).toEqual(['o1', 'o2']);
    expect(body.data.message.id).toBe(MESSAGE_ID);
  });

  it('refuse un sondage à une seule option', async () => {
    const { app, handleMessage } = track(buildApp());
    const res = await create(app, { question: 'Q', options: ['seule'] });
    expect(res.statusCode).toBe(400);
    expect(handleMessage).not.toHaveBeenCalled();
  });

  it("refuse un non-membre sans rien écrire", async () => {
    const { app, handleMessage, store } = track(buildApp());
    const res = await create(app, QUESTION, STRANGER_USER);
    expect(res.statusCode).toBe(403);
    expect(handleMessage).not.toHaveBeenCalled();
    expect(store.polls).toHaveLength(0);
  });

  it('refuse un membre banni encore marqué actif : la participation VIVANTE, pas `isActive` nu', async () => {
    const { app, handleMessage, store } = track(buildApp());
    const res = await create(app, QUESTION, BANNED_USER);
    expect(res.statusCode).toBe(403);
    expect(handleMessage).not.toHaveBeenCalled();
    expect(store.polls).toHaveLength(0);
  });

  it('refuse dans une conversation chiffrée de bout en bout (fail-closed)', async () => {
    const { app, handleMessage } = track(buildApp({ encryptionMode: 'e2ee' }));
    const res = await create(app, QUESTION);
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('POLL_E2EE_UNSUPPORTED');
    expect(handleMessage).not.toHaveBeenCalled();
  });

  it('le bout en bout activé pendant l’écriture : le sondage est effacé, son message aussi, rien n’est diffusé (#26064)', async () => {
    const { app, store, prisma, socketIOHandler } = track(buildApp({ turnsEndToEnd: true }));
    const res = await create(app, QUESTION);
    await flush();
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('POLL_E2EE_UNSUPPORTED');
    expect(store.polls).toHaveLength(0);
    expect(prisma.message.delete).toHaveBeenCalledWith({ where: { id: MESSAGE_ID } });
    expect(socketIOHandler.broadcastMessage).not.toHaveBeenCalled();
  });

  it('la conversation effacée pendant l’écriture : aucun sondage ne lui survit, rien n’est diffusé (#24284)', async () => {
    const { app, store, socketIOHandler } = track(buildApp({ erasedMeanwhile: true }));
    const res = await create(app, QUESTION);
    await flush();
    expect(res.statusCode).toBe(400);
    expect(store.polls).toHaveLength(0);
    expect(socketIOHandler.broadcastMessage).not.toHaveBeenCalled();
  });

  it('régime illisible après l’écriture : question et sondage effacés, et l’envoi est REJOUABLE (#26064)', async () => {
    const { app, store, prisma, socketIOHandler } = track(buildApp({ regimeUnreadable: true }));
    const res = await create(app, { ...QUESTION, clientMessageId: 'cmid-panne' });
    await flush();
    expect(res.statusCode).toBe(503);
    expect(res.json().code).toBe('MESSAGE_SEND_RETRYABLE');
    expect(store.polls).toHaveLength(0);
    expect(prisma.message.delete).toHaveBeenCalledWith({ where: { id: MESSAGE_ID } });
    expect(socketIOHandler.broadcastMessage).not.toHaveBeenCalled();
  });

  it("refuse une échéance passée AVANT d'envoyer le message : rien n'est écrit, rien n'est retiré", async () => {
    const { app, handleMessage, store, prisma } = track(buildApp());
    const res = await create(app, { ...QUESTION, closesAt: '2020-01-01T00:00:00.000Z' });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('POLL_CLOSES_AT_PAST');
    expect(handleMessage).not.toHaveBeenCalled();
    expect(prisma.message.update).not.toHaveBeenCalled();
    expect(store.polls).toHaveLength(0);
  });

  it("ne greffe pas de sondage sur un message ordinaire rejoué sous la même clé d'idempotence", async () => {
    const { app, store, socketIOHandler } = track(buildApp({ replayOf: 'text' }));
    const res = await create(app, { ...QUESTION, clientMessageId: 'cmid-deja-pris' });
    await flush();
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('CLIENT_MESSAGE_ID_TAKEN');
    expect(store.polls).toHaveLength(0);
    expect(socketIOHandler.broadcastMessage).not.toHaveBeenCalled();
  });

  it("un rejeu de la clé d'un sondage RETIRÉ est refusé en 409 : aucun sondage greffé sur un message invisible", async () => {
    const { app, store, socketIOHandler } = track(buildApp({ replayOf: 'poll', replayedMessageWithdrawn: true }));
    const res = await create(app, { ...QUESTION, clientMessageId: 'cmid-retire' });
    await flush();
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('CLIENT_MESSAGE_ID_TAKEN');
    expect(store.polls).toHaveLength(0);
    expect(socketIOHandler.broadcastMessage).not.toHaveBeenCalled();
  });

  it("deux créations concurrentes du même sondage : la perdante rend celui de la gagnante et ne retire pas le message", async () => {
    const { app, store, prisma } = track(buildApp({ concurrentPollCreate: true }));
    const res = await create(app, { ...QUESTION, clientMessageId: 'cmid-double' });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.poll.options.map((option: { id: string }) => option.id)).toEqual(['o1', 'o2']);
    expect(store.polls).toHaveLength(1);
    expect(prisma.message.update).not.toHaveBeenCalled();
  });

  it("un message rejoué (doublon) n'est jamais retiré quand la création de son sondage échoue", async () => {
    const { app, prisma } = track(buildApp({ replayOf: 'poll', pollCreateFails: true }));
    const res = await create(app, { ...QUESTION, clientMessageId: 'cmid-rejoue' });
    expect(res.statusCode).toBe(500);
    expect(prisma.message.update).not.toHaveBeenCalled();
  });

  it("un message neuf dont le sondage échoue est retiré avant toute diffusion", async () => {
    const { app, prisma, socketIOHandler } = track(buildApp({ pollCreateFails: true }));
    const res = await create(app, QUESTION);
    await flush();
    expect(res.statusCode).toBe(500);
    expect(prisma.message.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ deletedAt: expect.any(Date) }) }));
    expect(socketIOHandler.broadcastMessage).not.toHaveBeenCalled();
  });

  it("ne relit les membres que d'une conversation directe : un salon de groupe ne charge pas son effectif", async () => {
    const { app, conversationSelects } = track(buildApp());
    await create(app, QUESTION);
    expect(conversationSelects.length).toBeGreaterThan(0);
    for (const select of conversationSelects) expect(select).not.toHaveProperty('participants');
  });

  it("refuse le sondage d'un bloqué en direct, même quand des lignes vivantes sans compte précèdent la contrepartie", async () => {
    blockedPairs.add([ALICE_USER, BOB_USER].sort().join(':'));
    try {
      const { app, handleMessage, store } = track(buildApp({ conversationType: 'direct', directMembers: [null, ALICE_USER, null, BOB_USER] }));
      const res = await create(app, QUESTION);
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe('USER_BLOCKED');
      expect(handleMessage).not.toHaveBeenCalled();
      expect(store.polls).toHaveLength(0);
    } finally {
      blockedPairs.clear();
    }
  });

  it("ne crée pas de sondage quand l'envoi du message est refusé", async () => {
    const { app, store } = track(buildApp({ sendFails: true }));
    const res = await create(app, QUESTION);
    expect(res.statusCode).toBe(403);
    expect(store.polls).toHaveLength(0);
  });
});

describe('PUT/DELETE /conversations/:id/messages/:messageId/poll/vote', () => {
  it('un membre vote, la room reçoit poll:voted', async () => {
    const { app, emitted } = track(buildApp());
    await create(app, QUESTION);
    const res = await vote(app, ['o2']);
    expect(res.statusCode).toBe(200);
    expect(res.json().data.myOptionIds).toEqual(['o2']);
    const voted = emitted.filter((entry) => entry.event === 'poll:voted');
    expect(voted).toHaveLength(1);
    expect(voted[0].room).toBe(`conversation:${CONVERSATION_ID}`);
  });

  it('refuse le vote d’un non-membre', async () => {
    const { app, store } = track(buildApp());
    await create(app, QUESTION);
    const res = await vote(app, ['o1'], STRANGER_USER);
    expect(res.statusCode).toBe(403);
    expect(store.votes).toHaveLength(0);
  });

  it('refuse le vote d’un membre banni encore marqué actif', async () => {
    const { app, store } = track(buildApp());
    await create(app, QUESTION);
    const res = await vote(app, ['o1'], BANNED_USER);
    expect(res.statusCode).toBe(403);
    expect(store.votes).toHaveLength(0);
  });

  it('refuse un vote en clair une fois la conversation passée en bout en bout', async () => {
    const built = track(buildApp());
    await create(built.app, QUESTION);
    const e2ee = track(buildApp({ encryptionMode: 'e2ee' }));
    await e2ee.store.prisma.poll.create({ data: { ...(built.store.polls[0] as object) } as never });
    const res = await vote(e2ee.app, ['o1']);
    expect(res.statusCode).toBe(409);
    expect(e2ee.store.votes).toHaveLength(0);
  });

  it('répond 404 pour un message sans sondage, 400 pour une option inconnue', async () => {
    const { app } = track(buildApp());
    expect((await vote(app, ['o1'])).statusCode).toBe(404);
    await create(app, QUESTION);
    const res = await vote(app, ['o7']);
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('POLL_INVALID_CHOICE');
  });

  it('retire le vote du membre', async () => {
    const { app, store } = track(buildApp());
    await create(app, QUESTION);
    await vote(app, ['o1']);
    const res = await app.inject({ method: 'DELETE', url: `/conversations/${CONVERSATION_ID}/messages/${MESSAGE_ID}/poll/vote`, headers: { 'x-user': BOB_USER } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.myOptionIds).toEqual([]);
    expect(store.votes).toHaveLength(0);
  });
});

describe('GET /conversations/:id/messages/:messageId/poll', () => {
  it("sert les décomptes sans nommer les votants d'un sondage anonyme", async () => {
    const { app } = track(buildApp());
    await create(app, { ...QUESTION, anonymous: true });
    await vote(app, ['o1']);
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONVERSATION_ID}/messages/${MESSAGE_ID}/poll`, headers: { 'x-user': ALICE_USER } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.options[0].votes).toBe(1);
    expect(res.body).not.toContain(BOB);
  });

  it('nomme les votants d’un sondage public', async () => {
    const { app } = track(buildApp());
    await create(app, QUESTION);
    await vote(app, ['o1']);
    const res = await app.inject({ method: 'GET', url: `/conversations/${CONVERSATION_ID}/messages/${MESSAGE_ID}/poll`, headers: { 'x-user': ALICE_USER } });
    expect(res.json().data.options[0].voterParticipantIds).toEqual([BOB]);
  });
});

describe('POST /conversations/:id/messages/:messageId/poll/close', () => {
  it("ferme pour l'auteur et refuse aux autres", async () => {
    const { app, emitted } = track(buildApp());
    await create(app, QUESTION);
    const path = `/conversations/${CONVERSATION_ID}/messages/${MESSAGE_ID}/poll/close`;
    expect((await app.inject({ method: 'POST', url: path, headers: { 'x-user': BOB_USER } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: path, headers: { 'x-user': ALICE_USER } })).statusCode).toBe(200);
    expect(emitted.filter((entry) => entry.event === 'poll:closed')).toHaveLength(1);
  });
});
