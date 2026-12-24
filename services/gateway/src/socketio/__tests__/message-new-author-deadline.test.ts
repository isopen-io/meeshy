/**
 * #26334 — `message:new` porte l'échéance aux DESTINATAIRES : c'est leur
 * réception. Les appareils de l'AUTEUR, servis à part (`senderPayload`), ne la
 * reçoivent que si l'accusé de réception leur est servi. Les DEUX producteurs :
 * socket (`MessageHandler`) et REST/ZMQ (`MeeshySocketIOManager`).
 *
 * @jest-environment node
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';

import { getIoState } from './helpers/message-new-parity-mocks';
import { MeeshySocketIOManager } from '../MeeshySocketIOManager';
import { makeTranslationService, makePrisma, makeContractMessage, CONVERSATION_ID } from './helpers/message-new-parity-fixtures';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { findManyIn, type MongoDocument } from '../../__tests__/helpers/mongo-where';
import { startsTimersIn } from '../../__tests__/unit/message-lifetime/fixtures';
import { clearPrivacyPreferencesCache } from '../../services/preferences/privacy-cache';

const ONE_HOUR = 3600;
const RECEIVED_AT = new Date(Date.now() - 60_000);
const ENDS_AT = new Date(RECEIVED_AT.getTime() + ONE_HOUR * 1000);
const AUTHOR = { id: 'sender-participantId', userId: 'sender-userId' };
const PEER = { id: 'peer-participantId', userId: 'peer-userId' };

type Emission = { room: unknown; event: unknown; payload: Record<string, unknown> };

describe('message:new — l’échéance d’un message, pour son auteur et pour les autres (#26334)', () => {
  let manager: any;
  let prisma: any;
  let ioState: ReturnType<typeof getIoState>;
  let emissions: Emission[];

  const peopled = (type: string, privacy: MongoDocument[] = []) => {
    const participants = [AUTHOR, PEER].map((person) => ({
      ...person, conversationId: CONVERSATION_ID, isActive: true, joinedAt: new Date('2026-01-01T00:00:00.000Z'), conversation: { type }, user: null,
    }));
    prisma.participant.findMany = findManyIn(participants).findMany;
    prisma.userPreferences = findManyIn(privacy);
    prisma.userPreference = { findMany: async () => [] };
    prisma.userRelation = { findMany: async () => [] };
    prisma.friendRequest = { findMany: async () => [] };
  };
  const ghost = (userId: string) => ({ userId, privacy: { showDeliveryReceipts: false, showReadReceipts: false } });

  beforeEach(async () => {
    clearPrivacyPreferencesCache();
    ioState = getIoState();
    emissions = [];
    (ioState.to as any).mockImplementation((room: unknown) => {
      const chain: Record<string, unknown> = {};
      chain.except = () => chain;
      chain.to = () => chain;
      chain.emit = (event: unknown, payload: Record<string, unknown>) => { emissions.push({ room, event, payload }); return true; };
      return chain;
    });
    prisma = makePrisma();
    manager = new MeeshySocketIOManager({} as any, prisma, makeTranslationService() as any);
    await manager.initialize();
  });
  afterEach(() => { (ioState.to as any).mockReturnValue(ioState.toChain); });

  /** Tout juste envoyé par REST, l'auteur est nommé par son COMPTE (`MessagingService.createSuccessResponse`) ; relu, par sa participation. */
  const identities = { 'participation': { senderId: AUTHOR.id }, 'compte': { senderId: AUTHOR.userId, senderParticipantId: AUTHOR.id } };
  const sent = (author: keyof typeof identities) => makeContractMessage({
    isEncrypted: false, encryptionMode: null, encryptedContent: null, encryptionMetadata: null, isViewOnce: false, maxViewOnceCount: null,
    forwardedFromId: null, forwardedFromConversationId: null, storyReplyToId: null, content: 'bonjour',
    lifetimeSeconds: ONE_HOUR, lifetimeStartedAt: RECEIVED_AT, lifetimeEndsAt: ENDS_AT, ...identities[author],
  });
  const deadlineIn = (room: string, event: string = SERVER_EVENTS.MESSAGE_NEW) => {
    const mine = emissions.filter((emission) => emission.event === event && [emission.room].flat().includes(room));
    expect(mine).toHaveLength(1);
    expect(mine[0]!.payload.lifetimeStartedAt).toBeUndefined();
    return { lifetimeSeconds: mine[0]!.payload.lifetimeSeconds, lifetimeEndsAt: mine[0]!.payload.lifetimeEndsAt };
  };

  describe.each([
    ['socket', () => manager.messageHandler.broadcastNewMessage(sent('participation'), CONVERSATION_ID)],
    ['REST/ZMQ', () => manager.broadcastMessage(sent('participation'), CONVERSATION_ID)],
    ['REST, tout juste envoyé', () => manager.broadcastMessage(sent('compte'), CONVERSATION_ID)],
  ])('transport %s', (_name, broadcast) => {
    it.each([
      ['l’autre est fantôme', PEER.userId],
      ['l’auteur est fantôme', AUTHOR.userId],
    ])('en directe, %s : la date aux autres, pas à l’auteur', async (_who, hidden) => {
      peopled('direct', [ghost(hidden)]);
      await broadcast();
      expect(deadlineIn(ROOMS.conversation(CONVERSATION_ID))).toEqual({ lifetimeSeconds: ONE_HOUR, lifetimeEndsAt: ENDS_AT });
      expect(deadlineIn(ROOMS.user(AUTHOR.userId))).toEqual({ lifetimeSeconds: ONE_HOUR, lifetimeEndsAt: null });
    });

    it.each(['direct', 'group'])('%s, réception partagée : la date à tous', async (type) => {
      peopled(type);
      await broadcast();
      expect(deadlineIn(ROOMS.conversation(CONVERSATION_ID))).toEqual({ lifetimeSeconds: ONE_HOUR, lifetimeEndsAt: ENDS_AT });
      expect(deadlineIn(ROOMS.user(AUTHOR.userId))).toEqual({ lifetimeSeconds: ONE_HOUR, lifetimeEndsAt: ENDS_AT });
    });
  });

  describe('une ligne système, en directe', () => {
    const UNTOLD = { lifetimeSeconds: null, lifetimeEndsAt: null };
    const WAITING = { lifetimeStartedAt: null, lifetimeEndsAt: new Date(Date.now() + 31 * 24 * ONE_HOUR * 1000) };
    const line = (engraved: object) => ({
      ...sent('participation'), messageType: 'system', messageSource: 'system', content: 'Appel audio · 00:30', metadata: { kind: 'call' }, ...engraved,
    });
    const rewritten = async (engraved: object, present: ReadonlyArray<{ readonly userId: string }> = []) => {
      const summary = line(engraved);
      prisma.message.findUnique = async () => summary;
      prisma.$runCommandRaw = startsTimersIn([summary]);
      prisma.notification = { updateMany: async () => ({ count: 0 }) };
      present.forEach(({ userId }) => manager.connectedUsers.set(userId, { id: userId, socketId: `socket-${userId}`, isAnonymous: false }));
      await manager.broadcastMessageEdited(summary, CONVERSATION_ID);
      return summary;
    };

    it('un avis qui attend sa réception ne dit rien de sa durée : un client la compterait lui-même', async () => {
      peopled('direct');
      await manager.broadcastMessage(line(WAITING), CONVERSATION_ID);
      expect(deadlineIn(ROOMS.conversation(CONVERSATION_ID))).toEqual(UNTOLD);
      expect(deadlineIn(ROOMS.user(AUTHOR.userId))).toEqual(UNTOLD);
    });

    it('un résumé d’appel non plus : elle se compterait depuis « Appel en cours »', async () => {
      peopled('direct');
      await rewritten(WAITING);
      expect(deadlineIn(ROOMS.conversation(CONVERSATION_ID), SERVER_EVENTS.MESSAGE_EDITED)).toEqual(UNTOLD);
    });

    it('sa date, partie, se dit à la conversation si l’auteur peut la lire, sinon à personne', async () => {
      const started = { lifetimeStartedAt: RECEIVED_AT, lifetimeEndsAt: ENDS_AT };
      peopled('direct');
      await rewritten(started);
      expect(deadlineIn(ROOMS.conversation(CONVERSATION_ID), SERVER_EVENTS.MESSAGE_EDITED)).toEqual({ lifetimeSeconds: ONE_HOUR, lifetimeEndsAt: ENDS_AT });

      emissions = [];
      clearPrivacyPreferencesCache();
      peopled('direct', [ghost(PEER.userId)]);
      await rewritten(started);
      expect(deadlineIn(ROOMS.conversation(CONVERSATION_ID), SERVER_EVENTS.MESSAGE_EDITED)).toEqual(UNTOLD);
    });

    it.each([
      ['le pair a l’application ouverte : la durée court de l’instant où le résumé l’atteint', [AUTHOR, PEER], expect.any(Date)],
      ['seul l’auteur l’a ouverte : le résumé attend toujours', [AUTHOR], null],
    ])('%s', async (_who, present, startedAt) => {
      peopled('direct');
      expect(await rewritten(WAITING, present)).toMatchObject({ lifetimeStartedAt: startedAt });
    });
  });
});
