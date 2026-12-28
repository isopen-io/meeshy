/**
 * #26042 — une ligne NÉE masquée (la phrase d'un Bring fantôme) part par la diffusion ORDINAIRE : son auteur reçoit la
 * même suite d'événements, dans le même ordre et sous la même forme, accusé de remise compris ; la personne qui l'a
 * masquée n'en reçoit aucun. Un chemin à part se devinait : il n'émettait que `message:new`.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { getIoState } from './helpers/message-new-parity-mocks';
import { MeeshySocketIOManager } from '../MeeshySocketIOManager';
import { makeTranslationService, makePrisma, makeContractMessage, seedParticipantsAlways, CONVERSATION_ID } from './helpers/message-new-parity-fixtures';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { BORN_MASKED_AT } from '../maskedReaders';
import { broadcastReadStatus } from '../broadcastReadStatus';

const ME = ROOMS.user('sender-userId');
const PEER = 'peer-userId';
const THREAD = ROOMS.conversation(CONVERSATION_ID);
type Emission = { rooms: string[]; except: string[]; event: string; payload: Record<string, unknown> };

/** Rejoue une émission réelle : `to(...).to(...).except(...).emit(...)`. */
function record(ioState: ReturnType<typeof getIoState>, emissions: Emission[]): void {
  const chain = (rooms: string[], except: string[]): Record<string, unknown> => ({
    to: (more: string | string[]) => chain([...rooms, ...[more].flat()], except),
    except: (out: string | string[]) => chain(rooms, [...except, ...[out].flat()]),
    emit: (event: string, payload: Record<string, unknown>) => { emissions.push({ rooms, except, event, payload }); return true; },
  });
  (ioState.to as unknown as jest.Mock).mockImplementation(((room: string | string[]) => chain([room].flat(), [])) as never);
}

const reaches = (e: Emission, userId: string) =>
  !e.except.includes(ROOMS.user(userId)) && (e.rooms.includes(ROOMS.user(userId)) || e.rooms.includes(THREAD));

const shape = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(shape)
    : value instanceof Date ? 'date'
      : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => [k, shape(v)]))
        : typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value) ? 'date' : value;

describe('#26042 — la ligne née masquée, par la diffusion ordinaire', () => {
  let manager: any;
  let prisma: any;
  let ioState: ReturnType<typeof getIoState>;
  let emissions: Emission[];

  const message = (extra: Record<string, unknown> = {}) => makeContractMessage({
    isEncrypted: false, encryptionMode: null, encryptedContent: null, encryptionMetadata: null, isViewOnce: false, maxViewOnceCount: null,
    forwardedFromId: null, forwardedFromConversationId: null, storyReplyToId: null, content: 'J’ai besoin d’aide', ...extra,
  });
  const masked = () => message({ userDeletions: [{ userId: PEER }] });

  beforeEach(async () => {
    jest.clearAllMocks();
    ioState = getIoState();
    emissions = [];
    record(ioState, emissions);
    prisma = makePrisma();
    seedParticipantsAlways(prisma);
    manager = new MeeshySocketIOManager({} as any, prisma, makeTranslationService() as any);
    await manager.initialize();
  });
  afterEach(() => { (ioState.to as any).mockReturnValue(ioState.toChain); });

  /** La ligne telle que l'envoi la remet à la diffusion : `senderId` y est le COMPTE, le participant est à côté. */
  const sentRow = (row: unknown) => (jest.requireActual('../../services/messaging/MessagingService') as any).MessagingService.prototype.createSuccessResponse.call({}, row).data;

  const play = async (transport: 'rest' | 'socket', line: unknown): Promise<Emission[]> => {
    emissions.length = 0;
    const row = sentRow(line);
    expect(row).toMatchObject({ senderId: 'sender-userId', senderParticipantId: 'sender-participantId' });
    if (transport === 'rest') await manager.broadcastMessage(row, CONVERSATION_ID);
    else await manager.messageHandler.broadcastNewMessage(row, CONVERSATION_ID);
    await new Promise((resolve) => setImmediate(resolve));
    return [...emissions];
  };

  it.each(['rest', 'socket'] as const)('%s : même suite et même forme chez l’auteur, rien chez l’autre', async (transport) => {
    const ordinary = await play(transport, message());
    const ghost = await play(transport, masked());
    const mine = (all: Emission[]) => all.filter((e) => reaches(e, 'sender-userId')).map((e) => [e.event, shape(e.payload)]);

    expect(mine(ordinary).map(([event]) => event)).toEqual(expect.arrayContaining([SERVER_EVENTS.MESSAGE_NEW, SERVER_EVENTS.CONVERSATION_UPDATED]));
    expect(mine(ghost)).toEqual(mine(ordinary));
    expect(ordinary.some((e) => reaches(e, PEER))).toBe(true);
    expect(ghost.filter((e) => reaches(e, PEER))).toEqual([]);
    expect(JSON.stringify(ghost)).not.toContain('userDeletions');
    expect(ghost.some((e) => e.rooms.includes(ME))).toBe(true);
  });

  it.each(['rest', 'socket'] as const)('%s : répondre en citant la ligne masquée part SANS citation à l’autre, avec elle à l’auteur', async (transport) => {
    prisma.userMessageDeletion.findMany.mockImplementation(async (args: any) =>
      args?.where?.messageId === 'masked-1' && args.where.deletedAt?.getTime() === BORN_MASKED_AT.getTime() ? [{ userId: PEER }] : []);
    const all = await play(transport, message({
      content: 'tu l’as vu ?', replyToId: 'masked-1',
      replyTo: { id: 'masked-1', senderId: 'sender-participantId', content: 'J’ai besoin d’aide', originalLanguage: 'fr', messageType: 'text', createdAt: new Date(), attachments: [], sender: null },
    }));
    const news = all.filter((e) => e.event === SERVER_EVENTS.MESSAGE_NEW);
    const toPeer = news.filter((e) => reaches(e, PEER));
    expect(toPeer).toHaveLength(1);
    expect(toPeer[0].payload).toMatchObject({ content: 'tu l’as vu ?' });
    expect(JSON.stringify(toPeer[0].payload)).not.toMatch(/masked-1|besoin/);
    expect(JSON.stringify(news.find((e) => e.rooms.includes(ME))?.payload)).toContain('besoin');
  });

  it.each([
    ['rest', 'soi-même', 'sender-participantId', false],
    ['socket', 'soi-même', 'sender-participantId', false],
    ['rest', 'un auteur inconnu', null, false],
    ['rest', 'l’autre', 'peer-participantId', true],
    ['socket', 'l’autre', 'peer-participantId', true],
  ] as const)('#26082 — %s, masques illisibles, en citant %s : la citation de %s part à l’autre : %s', async (transport, _who, senderId, quoted) => {
    prisma.userMessageDeletion.findMany.mockRejectedValue(new Error('db'));
    const all = await play(transport, message({
      content: 'tu l’as vu ?', replyToId: 'quoted-1', userDeletions: [],
      replyTo: { id: 'quoted-1', senderId, content: 'J’ai besoin d’aide', originalLanguage: 'fr', messageType: 'text', createdAt: new Date(), attachments: [], sender: null },
    }));
    const news = all.filter((e) => e.event === SERVER_EVENTS.MESSAGE_NEW);
    const toPeer = news.filter((e) => reaches(e, PEER));
    expect(toPeer).toHaveLength(1);
    expect(JSON.stringify(toPeer[0].payload)).toContain('tu l’as vu');
    expect(/quoted-1|besoin/.test(JSON.stringify(toPeer[0].payload))).toBe(quoted);
    expect(JSON.stringify(news.find((e) => reaches(e, 'sender-userId'))?.payload)).toContain('besoin');
  });

  const selfQuote = () => message({
    content: 'tu l’as vu ?', replyToId: 'quoted-1', userDeletions: [],
    replyTo: { id: 'quoted-1', senderId: 'sender-participantId', content: 'J’ai besoin d’aide', originalLanguage: 'fr', messageType: 'text', createdAt: new Date(), attachments: [], sender: null },
  });
  const queued = () => {
    const enqueue = jest.fn(async (..._args: unknown[]) => true);
    for (const owner of [manager, manager.messageHandler]) Object.assign(owner, { deliveryQueue: { enqueue } });
    return () => JSON.stringify(enqueue.mock.calls);
  };

  it.each(['rest', 'socket'] as const)('#26082 — %s, masques ET participants illisibles : la réponse part, la citation de soi-même à personne (#26215)', async (transport) => {
    prisma.userMessageDeletion.findMany.mockRejectedValue(new Error('db'));
    prisma.participant.findMany.mockRejectedValue(new Error('db'));
    const news = (await play(transport, selfQuote())).filter((e) => e.event === SERVER_EVENTS.MESSAGE_NEW);
    const toOthers = news.filter((e) => e.rooms.includes(THREAD));
    expect(toOthers.length).toBeGreaterThan(0);
    expect(JSON.stringify(toOthers)).toContain('tu l’as vu');
    expect(JSON.stringify(toOthers)).not.toMatch(/quoted-1|besoin/);
    const echo = JSON.stringify(news.find((e) => e.rooms.includes(ME))?.payload);
    expect(echo).toContain('tu l’as vu');
    expect(echo).not.toMatch(/quoted-1|besoin/);
  });

  it.each(['rest', 'socket'] as const)('#26082 — %s, masques illisibles : la file hors ligne ne garde pas la citation', async (transport) => {
    const written = queued();
    prisma.userMessageDeletion.findMany.mockRejectedValue(new Error('db'));
    await play(transport, selfQuote());
    expect(written()).toContain('tu l’as vu');
    expect(written()).not.toMatch(/quoted-1|besoin/);
  });

  it.each(['rest', 'socket'] as const)('#26082 — %s, masques illisibles : l’éphémère cité, déjà échu pour l’autre, garde son échéance', async (transport) => {
    const consumed = new Date(Date.now() - 60_000);
    prisma.userMessageDeletion.findMany.mockRejectedValue(new Error('db'));
    prisma.message = { ...prisma.message, findMany: jest.fn(async (args: any) => args?.where?.id?.in?.includes('quoted-1')
      ? [{ id: 'quoted-1', replyToId: null, senderId: 'sender-participantId', ephemeralDuration: 30, effectFlags: 0, expiresAt: null }] : []) };
    prisma.messageStatusEntry = { ...prisma.messageStatusEntry, findMany: jest.fn(async () =>
      [{ messageId: 'quoted-1', participantId: 'peer-participantId', ephemeralExpiresAt: consumed, participant: { id: 'peer-participantId', userId: PEER } }]) };
    const toPeer = (await play(transport, selfQuote())).filter((e) => e.event === SERVER_EVENTS.MESSAGE_NEW && reaches(e, PEER));
    expect(toPeer).toHaveLength(1);
    expect(toPeer[0].payload).toMatchObject({ content: '', expiresAt: consumed });
    expect(JSON.stringify(toPeer[0].payload)).not.toMatch(/quoted-1|besoin|tu l’as vu/);
  });
});

describe('#26042 — l’accusé de remise d’une ligne née masquée', () => {
  const receipt = async (maskedFor: readonly string[]) => {
    const emissions: Emission[] = [];
    const ioState = { to: jest.fn() } as never as ReturnType<typeof getIoState>;
    record(ioState, emissions);
    const summary = { messageId: 'm-1', totalMembers: 2, deliveredCount: 1, readCount: 0, readByAllAt: null };
    await broadcastReadStatus({
      io: ioState as never,
      prisma: { participant: { findMany: async () => [] }, userMessageDeletion: { findMany: async () => maskedFor.map((userId) => ({ userId, messageId: 'm-1' })) } } as never,
      readStatusService: { getLatestMessageSummary: async () => summary, measureUnreadCount: async () => ({ count: 0, complete: true }) } as never,
      privacyPreferencesService: { shouldShowReadReceipts: async () => true, readersWithholdingTrace: async () => new Set() } as never,
    }, {
      conversationId: CONVERSATION_ID, participantId: 'peer-participantId', userId: PEER, isAnonymous: false, type: 'received', messageIds: ['m-1'],
      participants: [{ id: 'sender-participantId', userId: 'sender-userId' }, { id: 'peer-participantId', userId: PEER }],
    });
    return emissions;
  };
  it('l’auteur reçoit le même accusé, l’autre n’en reçoit aucun', async () => {
    const [ordinary, ghost] = [await receipt([]), await receipt([PEER])];
    const mine = (all: Emission[]) => all.filter((e) => reaches(e, 'sender-userId')).map((e) => [e.event, shape(e.payload)]);
    expect(mine(ordinary)).toHaveLength(1);
    expect(mine(ghost)).toEqual(mine(ordinary));
    expect(ordinary.some((e) => reaches(e, PEER))).toBe(true);
    expect(ghost.some((e) => reaches(e, PEER))).toBe(false);
  });
});
