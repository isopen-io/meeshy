/**
 * #23979 — le rattrapage de sonnerie (`call:check-active`) et l'initiation
 * (`call:initiate`) émettent le MÊME `call:initiated` pour une même session :
 * le rattrapage le construit par `buildCallInitiatedEvent`, il ne le recopie
 * pas champ par champ. Une copie divergerait en silence au premier champ
 * ajouté au constructeur — c'est ce qu'a produit #23843 pour le titre.
 */

import { jest, describe, it, expect } from '@jest/globals';

jest.mock('../../../services/CallService', () => ({
  ...(jest.requireActual('../../../services/CallService') as object),
  CallService: jest.fn(),
}));
jest.mock('../../../services/notifications/NotificationService', () => ({ NotificationService: jest.fn() }));
jest.mock('../../../services/PushNotificationService', () => ({ PushNotificationService: jest.fn() }));
jest.mock('../../../middleware/validation', () => ({
  validateSocketEvent: jest.fn(),
  isValidationFailure: jest.fn((r: { success: boolean }) => !r.success),
}));
jest.mock('../../../utils/socket-rate-limiter', () => {
  const { limiterModuleDouble } = require('../../helpers/socket-rate-limiter-double');
  return limiterModuleDouble({
    actual: jest.requireActual('../../../utils/socket-rate-limiter'),
    probes: { allowed: jest.fn<() => Promise<boolean>>().mockResolvedValue(true) },
    module: { checkSocketRateLimit: jest.fn<() => Promise<boolean>>().mockResolvedValue(true) },
  });
});
jest.mock('../../../utils/logger', () => ({
  logger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { CALL_EVENTS } from '@meeshy/shared/types/video-call';
import { buildCallInitiatedEvent } from '../../../socketio/call-ring';
import { CallEventsHandler } from '../../../socketio/CallEventsHandler';

const CALL_ID = 'call-replay-builder';
const CONVERSATION_ID = 'conv-replay-builder';
const ICE_SERVERS = [{ urls: 'turn:turn.example.test:3478', username: 'u', credential: 'c' }];

const ringingSession = () => ({
  id: CALL_ID,
  conversationId: CONVERSATION_ID,
  mode: 'sfu',
  metadata: { type: 'video' },
  initiator: { id: 'alice', username: 'alice', displayName: 'Alice', avatar: 'https://cdn.test/alice.png' },
  conversation: { type: 'group', title: `  ${'a'.repeat(79)}😀${'b'.repeat(40)}  ` },
  participants: [
    {
      id: 'cp-alice',
      callSessionId: CALL_ID,
      participantId: 'part-alice',
      role: 'initiator',
      joinedAt: new Date('2026-12-18T10:00:00.000Z'),
      leftAt: null,
      isAudioEnabled: true,
      isVideoEnabled: true,
      participant: {
        userId: 'alice',
        displayName: '',
        avatar: null,
        user: { username: 'alice', displayName: 'Alice', avatar: 'https://cdn.test/alice.png' },
      },
    },
    {
      id: 'cp-guest',
      callSessionId: CALL_ID,
      participantId: 'part-guest',
      role: 'participant',
      joinedAt: new Date('2026-12-18T10:00:05.000Z'),
      leftAt: null,
      isAudioEnabled: true,
      isVideoEnabled: false,
      participant: { userId: null, displayName: 'Invité', avatar: null, user: null },
    },
  ],
});

const replayedPayload = async (): Promise<unknown> => {
  const handlers: Record<string, () => Promise<void>> = {};
  const emitted: Array<{ event: string; payload: unknown }> = [];
  const socket = {
    id: 'socket-reconnecting',
    on: (event: string, fn: () => Promise<void>) => { handlers[event] = fn; },
    emit: (event: string, payload: unknown) => { emitted.push({ event, payload }); },
    to: () => ({ emit: () => undefined }),
    rooms: new Set<string>(['socket-reconnecting']),
    data: {},
  };
  const prisma = {
    participant: { findMany: async () => [{ conversationId: CONVERSATION_ID }] },
    callSession: { findMany: async () => [{ id: CALL_ID }] },
    callParticipant: { findMany: async () => [{ callSessionId: CALL_ID, leftAt: null }] },
  } as unknown as PrismaClient;
  const callService = {
    getCallSession: async () => ringingSession(),
    generateIceServers: () => ICE_SERVERS,
  };
  const handler = new CallEventsHandler(prisma, callService as never);
  handler.setupCallEvents(socket as never, { to: () => ({ emit: () => undefined }) } as never, () => 'bob');
  await handlers[CALL_EVENTS.CHECK_ACTIVE ?? 'call:check-active']();
  return emitted.find(e => e.event === CALL_EVENTS.INITIATED)?.payload;
};

describe('#23979 — le rattrapage de sonnerie émet l’événement du constructeur partagé', () => {
  it('call:initiated rejoué = buildCallInitiatedEvent(session, conversationId) + iceServers, objet entier', async () => {
    const session = ringingSession();
    const expected = { ...buildCallInitiatedEvent(session as never, session.conversationId), iceServers: ICE_SERVERS };
    expect(await replayedPayload()).toEqual(expected);
  });
});
