/**
 * Un nouveau message s'annonce par UN SEUL code, qu'il vienne de REST ou du WebSocket (#26576).
 *
 * Les deux chemins RÉELS sont joués l'un après l'autre sur le même message, et c'est leur DÉROULÉ qui est comparé : ce
 * qui part, vers qui, et dans quel ordre par rapport aux lectures. La charge elle-même est gardée par
 * `message-new-same-payload.test.ts` ; ce qu'une panne ne doit pas emporter, par `message-new-producer-parity.test.ts`.
 *
 * @jest-environment node
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { getIoState } from './helpers/message-new-parity-mocks';
import { MeeshySocketIOManager } from '../MeeshySocketIOManager';
import {
  makeTranslationService,
  makePrisma,
  makeContractMessage,
  seedParticipantsAlways,
  CONVERSATION_ID,
} from './helpers/message-new-parity-fixtures';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';

const READ_PARTICIPANTS = 'lecture des participants';
const QUEUE = 'file hors ligne';

const ordinary = (overrides: Record<string, unknown> = {}) =>
  makeContractMessage({
    content: 'Bonjour à tous',
    isEncrypted: false,
    encryptionMode: null,
    encryptedContent: null,
    encryptionMetadata: null,
    isViewOnce: false,
    maxViewOnceCount: null,
    forwardedFromId: null,
    forwardedFromConversationId: null,
    storyReplyToId: null,
    ...overrides,
  });

const quoted = {
  id: 'msg-cite-000000000',
  senderId: 'peer-participantId',
  content: 'La question',
  originalLanguage: 'fr',
  messageType: 'text',
  createdAt: new Date('2026-08-22T09:00:00.000Z'),
  sender: { id: 'peer-participantId', userId: 'peer-userId', displayName: 'Bob', type: 'member', user: { id: 'peer-userId', username: 'bob' } },
};

describe("un nouveau message s'annonce de la même façon par les deux chemins (#26576)", () => {
  let manager: any;
  let prisma: any;
  let ioState: ReturnType<typeof getIoState>;
  let trace: string[];

  beforeEach(async () => {
    jest.clearAllMocks();
    ioState = getIoState();
    ioState.to.mockClear();
    ioState.toEmit.mockClear();
    ioState.sockets.sockets.clear();
    ioState.sockets.adapter.rooms.clear();

    prisma = makePrisma();
    seedParticipantsAlways(prisma);
    manager = new MeeshySocketIOManager({} as any, prisma, makeTranslationService() as any);
    await manager.initialize();
    manager.setDeliveryQueue({ enqueue: async () => { trace.push(QUEUE); } } as any);

    trace = [];
    const rows = await prisma.participant.findMany();
    prisma.participant.findMany.mockImplementation(async (args: any) => {
      // `historyVisibleFrom` n'est demandé que par la lecture commune aux trois signaux (`participant-superset.ts`).
      if (args?.select?.historyVisibleFrom) trace.push(READ_PARTICIPANTS);
      return rows;
    });
    ioState.toEmit.mockImplementation((event: string) => { trace.push(event); return undefined; });
  });

  afterEach(() => {
    ioState.toEmit.mockImplementation(() => undefined);
  });

  const play = {
    'WebSocket': (message: unknown) => manager.messageHandler.broadcastNewMessage(message, CONVERSATION_ID),
    'REST/ZMQ': (message: unknown) => manager.broadcastMessage(message, CONVERSATION_ID),
  } as const;
  const paths = Object.keys(play) as ReadonlyArray<keyof typeof play>;

  /** L'accusé de remise part sans être attendu : il est hors du déroulé comparé. */
  async function traceOf(path: keyof typeof play, message: unknown): Promise<string[]> {
    trace.length = 0;
    await play[path](message);
    return trace.filter((step) => step !== SERVER_EVENTS.READ_STATUS_UPDATED);
  }

  it.each(paths)("%s : un message ordinaire part en direct AVANT la lecture des participants", async (path) => {
    const steps = await traceOf(path, ordinary());

    expect(steps[0]).toBe(SERVER_EVENTS.MESSAGE_NEW);
    expect(steps.indexOf(READ_PARTICIPANTS)).toBeGreaterThan(steps.lastIndexOf(SERVER_EVENTS.MESSAGE_NEW));
    expect(steps.filter((step) => step === READ_PARTICIPANTS)).toHaveLength(1);
  });

  it.each(paths)("%s : une réponse les lit avant, parce que sa citation se décide lecteur par lecteur", async (path) => {
    const steps = await traceOf(path, ordinary({ replyToId: quoted.id, replyTo: quoted }));

    expect(steps[0]).toBe(READ_PARTICIPANTS);
    expect(steps.filter((step) => step === READ_PARTICIPANTS)).toHaveLength(1);
  });

  it.each([
    ['ordinaire', () => ordinary()],
    ['qui répond', () => ordinary({ replyToId: quoted.id, replyTo: quoted })],
    ['transféré', () => ordinary({ forwardedFromId: 'msg-source', forwardedFromConversationId: 'conv-source' })],
    ['qui nomme quelqu\'un', () => ordinary({ content: 'Bonjour @bob', validatedMentions: ['bob'] })],
    ["d'un invité sans compte", () => ordinary({ sender: { id: 'sender-participantId', userId: null, displayName: 'Invité', type: 'anonymous', user: null } })],
    ["sans expéditeur", () => ordinary({ senderId: undefined, sender: undefined })],
  ])('un message %s suit le même déroulé par les deux chemins', async (_label, make) => {
    const socket = await traceOf('WebSocket', make());
    const rest = await traceOf('REST/ZMQ', make());

    expect(rest).toEqual(socket);
    expect(rest).toEqual(expect.arrayContaining([SERVER_EVENTS.MESSAGE_NEW, QUEUE, SERVER_EVENTS.CONVERSATION_UPDATED]));
  });

  it.each(paths)("%s : la file hors ligne passe avant tout ce qui n'est que confort", async (path) => {
    const steps = await traceOf(path, ordinary({ content: 'Bonjour @bob', validatedMentions: ['bob'] }));
    const queued = steps.indexOf(QUEUE);

    expect(queued).toBeGreaterThan(steps.lastIndexOf(SERVER_EVENTS.MESSAGE_NEW));
    [SERVER_EVENTS.MENTION_CREATED, SERVER_EVENTS.CONVERSATION_UPDATED, SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED]
      .map((event) => steps.indexOf(event))
      .filter((position) => position >= 0)
      .forEach((position) => expect(position).toBeGreaterThan(queued));
  });

  it.each(paths)('%s : une lecture des participants en échec ne retire pas la pastille de non-lus', async (path) => {
    const rows = [
      { id: 'sender-participantId', userId: 'sender-userId', joinedAt: new Date('2026-01-01T00:00:00.000Z') },
      { id: 'peer-participantId', userId: 'peer-userId', joinedAt: new Date('2026-01-01T00:00:00.000Z') },
    ];
    prisma.participant.findMany.mockImplementation(async (args: any) => {
      if (args?.select?.historyVisibleFrom) throw new Error('superset select unavailable');
      return rows;
    });

    expect(await traceOf(path, ordinary())).toContain(SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED);
  });
});

describe("il n'existe qu'un diffuseur de `message:new` (#26576)", () => {
  const SRC = join(__dirname, '..', '..');
  const sources = (directory: string): string[] =>
    readdirSync(directory).flatMap((entry) => {
      const path = join(directory, entry);
      if (entry === '__tests__' || entry === 'node_modules') return [];
      if (statSync(path).isDirectory()) return sources(path);
      return entry.endsWith('.ts') && !entry.endsWith('.test.ts') ? [path] : [];
    });
  const callersOf = (name: string) => {
    const call = new RegExp(`(?<!function )\\b${name}\\s*(?:<[^>]*>)?\\(`);
    return sources(SRC)
      .filter((path) => call.test(readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')))
      .map((path) => relative(SRC, path));
  };

  it.each(['emitMessageNewBestEffort', 'resolvePeerBroadcastSplit', 'readerSignedPlanBestEffort', 'buildNewMessagePayload'])(
    '%s n\'est appelé que par le diffuseur commun',
    (name) => {
      expect(callersOf(name)).toEqual(['socketio/newMessage/broadcastNewMessage.ts']);
    }
  );
});
