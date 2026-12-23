/**
 * #26215 — une réponse ne cite à un membre que ce que son historique lui ouvre. `message:new` est une diffusion de ROOM :
 * qui a le message cité sous son plancher est retiré de la room et reçoit la réponse, sans citation, sur sa room
 * personnelle. Les DEUX producteurs, la file, l'écho de l'expéditeur, l'aperçu de liste, et le coût en lectures.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';

import { getIoState } from './helpers/message-new-parity-mocks';
import { MeeshySocketIOManager } from '../MeeshySocketIOManager';
import { makeTranslationService, makePrisma, makeContractMessage, CONVERSATION_ID } from './helpers/message-new-parity-fixtures';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';

const CITED_AT = new Date('2026-09-29T09:00:00.000Z');
const BEFORE = new Date('2026-09-01T00:00:00.000Z');
const AFTER = new Date('2026-10-10T00:00:00.000Z');
const TEXT = 'le code du coffre est 4271';
const LINK = 'link-closed-history';

const cited = {
  id: 'quoted-message-0001', conversationId: CONVERSATION_ID, senderId: 'p-author', content: TEXT, originalLanguage: 'fr',
  messageType: 'text', effectFlags: 0, ephemeralDuration: null, expiresAt: null, deletedAt: null, createdAt: CITED_AT, attachments: [],
  sender: { id: 'p-author', userId: 'user-author', displayName: 'Ada', user: { username: 'ada' } },
};

const member = (id: string, over: Record<string, unknown> = {}) => ({
  id, userId: `user-${id}`, conversationId: CONVERSATION_ID, isActive: true, bannedAt: null, role: 'member', joinedAt: BEFORE,
  shareLinkId: null, historyVisibleFrom: null, permissions: null, anonymousSession: null, user: { role: 'USER' }, ...over,
});
const late = (id: string, over: Record<string, unknown> = {}) => member(id, { joinedAt: AFTER, permissions: { canViewHistory: false }, ...over });

type Emission = { room: unknown; excepted: unknown[]; event: unknown; payload: any };

describe('message:new — la citation d’avant le plancher d’un lecteur ne lui part pas (#26215)', () => {
  let manager: any;
  let prisma: any;
  let ioState: ReturnType<typeof getIoState>;
  let emissions: Emission[];
  let enqueued: Array<{ key: string; entry: any }>;

  const reply = (over: Record<string, unknown> = {}) => makeContractMessage({
    isEncrypted: false, encryptionMode: null, encryptedContent: null, encryptionMetadata: null, isViewOnce: false,
    maxViewOnceCount: null, forwardedFromId: null, forwardedFromConversationId: null, storyReplyToId: null,
    content: 'je réponds', replyToId: cited.id, replyTo: cited, ...over,
  });

  const seed = (rows: ReadonlyArray<Record<string, unknown>>, floorRead: 'ok' | 'down' = 'ok') => {
    const after = (bound: any, value: unknown) => bound?.gt instanceof Date && value instanceof Date && value > bound.gt;
    prisma.participant.findMany = jest.fn(async (args: any) => {
      const narrowing = args?.where?.AND?.[0]?.OR as ReadonlyArray<Record<string, any>> | undefined;
      if (floorRead === 'down' && args?.select?.historyVisibleFrom) throw new Error('base indisponible');
      return narrowing
        ? rows.filter((row) => narrowing.some((clause) => Object.entries(clause).every(([field, bound]) => after(bound, row[field]))))
        : rows;
    });
  };

  const messageNew = () => emissions.filter((e) => e.event === SERVER_EVENTS.MESSAGE_NEW);
  const personal = (key: string) => messageNew().filter((e) => e.room === ROOMS.user(key)).map((e) => e.payload);
  const inRoom = () => messageNew().find((e) => e.room === ROOMS.conversation(CONVERSATION_ID));
  const queuedFor = (key: string) => enqueued.filter((e) => e.key === key && (e.entry.eventType ?? 'new') === 'new').map((e) => e.entry.payload);

  beforeEach(async () => {
    jest.clearAllMocks();
    ioState = getIoState();
    emissions = [];
    enqueued = [];
    (ioState.to as any).mockImplementation((room: unknown) => {
      const excepted: unknown[] = [];
      const chain: Record<string, unknown> = {};
      chain.except = (rooms: unknown) => { excepted.push(...(Array.isArray(rooms) ? rooms : [rooms])); return chain; };
      chain.to = () => chain;
      chain.emit = (event: unknown, payload: unknown) => { emissions.push({ room, excepted, event, payload }); return true; };
      return chain;
    });
    prisma = makePrisma();
    prisma.message.findMany = jest.fn(async (args: any) => (args?.where?.id?.in?.includes(cited.id) ? [{ ...cited, replyToId: null }] : []));
    prisma.messageStatusEntry = { findMany: jest.fn(async () => []) };
    prisma.conversationShareLink = { findMany: jest.fn(async () => [{ id: LINK, allowViewHistory: false }]), findUnique: jest.fn(async () => null) };
    manager = new MeeshySocketIOManager({} as any, prisma, makeTranslationService() as any);
    await manager.initialize();
    manager.setDeliveryQueue({ enqueue: jest.fn(async (key: string, entry: any) => { enqueued.push({ key, entry }); }), drain: jest.fn(async () => []) });
  });

  afterEach(() => { (ioState.to as any).mockReturnValue(ioState.toChain); });

  const transports: ReadonlyArray<readonly [string, (message: unknown) => Promise<unknown>]> = [
    ['REST/ZMQ', (message) => manager.broadcastMessage(message, CONVERSATION_ID)],
    ['socket', (message) => manager.messageHandler.broadcastNewMessage(message, CONVERSATION_ID)],
  ];

  describe.each(transports)('transport %s', (_name, send) => {
    it('le lecteur arrivé après le cité reçoit la réponse sans citation, en direct comme dans la file ; la room garde la sienne', async () => {
      seed([member('old'), late('late')]);

      await send(reply());

      expect(inRoom()!.excepted).toContain(ROOMS.user('user-late'));
      expect(inRoom()!.payload.replyTo.content).toBe(TEXT);
      const [live, ...more] = personal('user-late');
      expect(more).toEqual([]);
      for (const served of [live, ...queuedFor('user-late')]) {
        expect(served.content).toBe('je réponds');
        expect([served.replyTo, served.replyToId]).toEqual([undefined, undefined]);
        expect(JSON.stringify(served)).not.toContain('4271');
      }
      expect(queuedFor('user-late')).toHaveLength(1);
      expect(queuedFor('user-old')[0].replyTo.content).toBe(TEXT);
      const previews = emissions.filter((e) => e.event === SERVER_EVENTS.CONVERSATION_UPDATED);
      expect(previews.length).toBeGreaterThan(0);
      expect(JSON.stringify(previews)).not.toContain('4271');
    });

    it.each([
      ['un lien qui ferme l’historique', { shareLinkId: LINK, userId: null, joinedAt: AFTER }],
      ['un octroi daté d’après le cité', { historyVisibleFrom: AFTER }],
    ])('le plancher vient de %s : même règle', async (_label, over) => {
      seed([member('old'), member('late', over)]);

      await send(reply());

      const key = (over as { userId?: null }).userId === null ? 'late' : 'user-late';
      expect(personal(key)).toHaveLength(1);
      expect(JSON.stringify(personal(key))).not.toContain('4271');
    });

    it('un membre arrivé tard à qui l’historique est ouvert garde la citation', async () => {
      seed([member('old'), member('late', { joinedAt: AFTER })]);

      await send(reply());

      expect(inRoom()!.excepted).not.toContain(ROOMS.user('user-late'));
      expect(inRoom()!.payload.replyTo.content).toBe(TEXT);
    });

    it('plancher illisible : la réponse part à chacun, sans citation', async () => {
      seed([member('old'), late('late')], 'down');

      await send(reply());

      expect(messageNew().length).toBeGreaterThan(0);
      expect(inRoom()!.payload.content).toBe('je réponds');
      expect(JSON.stringify(messageNew().map((e) => e.payload))).not.toContain('4271');
    });

    it('l’expéditeur lui-même sous plancher : son écho part sans la citation', async () => {
      const message = reply() as any;
      const senderUserId = message.sender.userId as string;
      seed([member('old'), late('sender', { id: message.senderId, userId: senderUserId })]);

      await send(message);

      const echo = personal(senderUserId);
      expect(echo).toHaveLength(1);
      expect(echo[0].content).toBe('je réponds');
      expect(JSON.stringify(echo)).not.toContain('4271');
    });

    const guest = (id: string) => late(id, { userId: null, permissions: null, shareLinkId: LINK, user: null });

    it('invité sous plancher dont le lien d’entrée est mort : retiré de la room, et rien sur sa room personnelle', async () => {
      seed([member('old'), guest('g-dead')]);
      prisma.conversationShareLink.findMany = jest.fn(async () => [{ id: LINK, allowViewHistory: false, isActive: false }]);

      await send(reply());

      expect(inRoom()!.excepted).toContain(ROOMS.user('g-dead'));
      expect(personal('g-dead')).toEqual([]);
    });

    it('lien d’entrée illisible : l’invité garde la réponse, personne ne reçoit la citation', async () => {
      seed([member('old'), guest('g-live')]);
      prisma.conversationShareLink.findMany = jest.fn(async () => { throw new Error('base indisponible'); });

      await send(reply());

      expect(inRoom()!.excepted.includes(ROOMS.user('g-live'))).toBe(personal('g-live').length === 1);
      expect(inRoom()!.payload.content).toBe('je réponds');
      expect(JSON.stringify(messageNew().map((e) => e.payload))).not.toContain('4271');
    });

    it('trop de membres arrivés après le cité pour tous les lire : la citation ne part à personne', async () => {
      seed([member('old'), late('late')]);
      const complete = prisma.participant.findMany;
      prisma.participant.findMany = jest.fn(async (args: any) => (args?.where?.AND && args?.select?.historyVisibleFrom
        ? Array.from({ length: args.take }, (_, i) => late(`l${i}`, { permissions: null }))
        : complete(args)));

      await send(reply());

      expect(inRoom()!.payload.content).toBe('je réponds');
      expect(JSON.stringify(messageNew().map((e) => e.payload))).not.toContain('4271');
    });

    it('un expéditeur sans compte, sous plancher : la room l’écarte, sa réponse lui revient une fois, sans la citation', async () => {
      const message = reply({ sender: { id: 'g-sender', userId: null, displayName: 'Invité', user: null }, senderId: 'g-sender' }) as any;
      seed([member('old'), guest('g-sender')]);

      await send(message);

      expect(inRoom()!.excepted).toContain(ROOMS.user('g-sender'));
      expect(personal('g-sender')).toHaveLength(1);
      expect(JSON.stringify(personal('g-sender'))).not.toContain('4271');
    });

    it('aucun lecteur sous plancher : la règle ne coûte pas une lecture', async () => {
      seed([member('old'), member('other')]);
      await send(reply({ replyToId: null, replyTo: null }));
      const plain = [prisma.participant.findMany.mock.calls.length, prisma.conversationShareLink.findMany.mock.calls.length];
      jest.clearAllMocks();

      await send(reply());

      expect([prisma.participant.findMany.mock.calls.length, prisma.conversationShareLink.findMany.mock.calls.length]).toEqual(plain);
    });
  });
});
