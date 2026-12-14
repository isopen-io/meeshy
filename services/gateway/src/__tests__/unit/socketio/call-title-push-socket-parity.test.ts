/**
 * #23843 — la sonnerie par push et la sonnerie par socket disent le MÊME nom
 * de groupe. Le push borne le titre à 80 points de code (charge APNs/FCM sous
 * 4 Ko) ; `call:initiated` servait le titre entier, à l'initiation comme au
 * rattrapage d'un client qui se reconnecte pendant la sonnerie.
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
import { buildIncomingCallPushes } from '../../../services/call-incoming-push';
import { buildCallInitiatedEvent } from '../../../socketio/call-ring';
import { CallEventsHandler } from '../../../socketio/CallEventsHandler';

const CALL_ID = 'call-group-long-title';
const CONVERSATION_ID = 'conv-group-long-title';

const longGroupTitle = (): string => `  ${'a'.repeat(79)}😀${'b'.repeat(40)}  `;

const ringingSession = (title: string | null) => ({
  id: CALL_ID,
  conversationId: CONVERSATION_ID,
  mode: 'p2p',
  metadata: { type: 'audio' },
  initiator: { id: 'alice', username: 'alice', displayName: 'Alice', avatar: null },
  conversation: { type: 'group', title },
  participants: [],
});

const pushedTitle = (title: string | null): string | undefined => {
  const [apple] = buildIncomingCallPushes({
    calleeUserId: 'bob',
    callId: CALL_ID,
    conversationId: CONVERSATION_ID,
    callerUserId: 'alice',
    callerName: 'Alice',
    callerAvatar: undefined,
    isVideo: false,
    language: 'fr',
    iceServersJson: '[]',
    isChinaDevice: false,
    voipCapable: true,
    conversationType: 'group',
    isGroup: true,
    conversationTitle: title,
  });
  return apple.payload.data?.conversationTitle;
};

const replayedTitle = async (title: string | null): Promise<unknown> => {
  const handlers: Record<string, () => Promise<void>> = {};
  const emitted: Array<{ event: string; payload: { conversationTitle?: unknown } }> = [];
  const socket = {
    id: 'socket-reconnecting',
    on: (event: string, fn: () => Promise<void>) => { handlers[event] = fn; },
    emit: (event: string, payload: { conversationTitle?: unknown }) => { emitted.push({ event, payload }); },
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
    getCallSession: async () => ringingSession(title),
    generateIceServers: () => [],
  };
  const handler = new CallEventsHandler(prisma, callService as never);
  handler.setupCallEvents(socket as never, { to: () => ({ emit: () => undefined }) } as never, () => 'bob');
  await handlers[CALL_EVENTS.CHECK_ACTIVE ?? 'call:check-active']();
  return emitted.find(e => e.event === CALL_EVENTS.INITIATED)?.payload.conversationTitle;
};

describe('#23843 — un titre de groupe au-delà de 80 caractères sonne pareil par push et par socket', () => {
  it('le push borne à 80 points de code sans couper la paire de substitution, puis « … »', () => {
    expect(pushedTitle(longGroupTitle())).toBe(`${'a'.repeat(79)}😀…`);
  });

  it('call:initiated porte le titre du push, à l’initiation', () => {
    const event = buildCallInitiatedEvent(ringingSession(longGroupTitle()) as never, CONVERSATION_ID);
    expect(event.conversationTitle).toBe(pushedTitle(longGroupTitle()));
  });

  it('call:initiated porte le titre du push, au rattrapage d’un client qui se reconnecte', async () => {
    expect(await replayedTitle(longGroupTitle())).toBe(pushedTitle(longGroupTitle()));
  });

  it('un titre blanc reste null sur la socket, et absent du push', async () => {
    const event = buildCallInitiatedEvent(ringingSession('   ') as never, CONVERSATION_ID);
    expect(event.conversationTitle).toBeNull();
    expect(await replayedTitle('   ')).toBeNull();
    expect(pushedTitle('   ')).toBeUndefined();
  });

  it('un titre court passe trimé, à l’identique des deux côtés', () => {
    const event = buildCallInitiatedEvent(ringingSession('  Équipe  ') as never, CONVERSATION_ID);
    expect(event.conversationTitle).toBe('Équipe');
    expect(pushedTitle('  Équipe  ')).toBe('Équipe');
  });
});
