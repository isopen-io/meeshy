/**
 * call:leave d'un appelé qui a DÉCROCHÉ avant la réponse SDP : aucun « appel
 * manqué » ne part (#23556).
 *
 * Le service écrit le statut ; le gestionnaire branche `handleMissedCall` sur ce
 * seul statut. Le témoin unitaire du lot prouve la première moitié ; celui-ci
 * prouve que les deux moitiés tiennent ENSEMBLE : vrai `CallEventsHandler`, vrai
 * `CallService`, Prisma simulé qui garde l'état écrit.
 *
 * Le témoin de contrôle (l'initiateur qui annule) prouve que l'espion n'est pas
 * muet : sans lui, « appelé 0 fois » serait vert sous un gestionnaire cassé.
 */

import { jest, describe, it, expect, beforeEach } from '@jest/globals';

jest.mock('../../../services/notifications/NotificationService', () => ({
  NotificationService: jest.fn(),
}));

jest.mock('../../../services/PushNotificationService', () => ({
  PushNotificationService: jest.fn(),
}));

jest.mock('../../../middleware/validation', () => ({
  validateSocketEvent: jest.fn(() => ({ success: true })),
  isValidationFailure: jest.fn((r: { success: boolean }) => !r.success),
}));

jest.mock('../../../utils/socket-rate-limiter', () => {
  const { limiterModuleDouble } = require('../../helpers/socket-rate-limiter-double');
  return limiterModuleDouble({
    actual: jest.requireActual('../../../utils/socket-rate-limiter'),
    probes: { allowed: jest.fn(() => true) },
    module: { checkSocketRateLimit: jest.fn<any>().mockResolvedValue(true) },
  });
});

jest.mock('../../../utils/logger', () => ({
  logger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import { CallEventsHandler } from '../../../socketio/CallEventsHandler';
import { CallService } from '../../../services/CallService';
import { CALL_EVENTS } from '@meeshy/shared/types/video-call';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { withLocalRooms } from '../../helpers/call-room-io';

const CALL_ID = '507f1f77bcf86cd799439021';
const CONV_ID = '507f1f77bcf86cd799439022';
const CALLER = 'user-caller';
const CALLEE = 'user-callee';

type Member = { readonly userId: string; readonly role: 'initiator' | 'participant' };

const MEMBERS: ReadonlyArray<Member> = [
  { userId: CALLER, role: 'initiator' },
  { userId: CALLEE, role: 'participant' },
];

function participantRow(member: Member) {
  return {
    id: `cp-${member.userId}`,
    callSessionId: CALL_ID,
    participantId: `p-${member.userId}`,
    role: member.role,
    joinedAt: new Date(Date.now() - 10_000),
    leftAt: null,
    isAudioEnabled: true,
    isVideoEnabled: false,
    participant: { id: `p-${member.userId}`, userId: member.userId, displayName: member.userId, user: { id: member.userId, username: member.userId, displayName: member.userId, avatar: null } },
  };
}

function makeWorld() {
  const written = { status: null as string | null, endReason: null as string | null };
  const session = () => ({
    id: CALL_ID,
    conversationId: CONV_ID,
    initiatorId: CALLER,
    mode: 'audio',
    status: written.status ?? 'connecting',
    version: 3,
    answeredAt: null,
    startedAt: new Date(Date.now() - 12_000),
    endedAt: written.status ? new Date() : null,
    endReason: written.endReason,
    duration: 0,
    metadata: {},
    participants: MEMBERS.map(participantRow),
    conversation: { id: CONV_ID, identifier: 'conv', type: 'direct', title: null },
  });
  const terminalWrite = jest.fn<any>(async ({ data }: { data: { status: string; endReason: string } }) => {
    written.status = data.status;
    written.endReason = data.endReason;
    return { count: 1 };
  });
  const tx = {
    callParticipant: {
      update: jest.fn<any>().mockResolvedValue({}),
      updateMany: jest.fn<any>().mockResolvedValue({ count: 1 }),
      count: jest.fn<any>().mockResolvedValue(1),
    },
    callSession: { updateMany: terminalWrite },
  };
  const prisma = {
    callSession: { findUnique: jest.fn<any>(async () => session()), update: jest.fn<any>().mockResolvedValue({}) },
    conversation: {
      findUnique: jest.fn<any>().mockResolvedValue({ type: 'direct' }),
      updateMany: jest.fn<any>().mockResolvedValue({ count: 1 }),
    },
    callParticipant: { findFirst: jest.fn<any>(async ({ where }: { where: { participantId: string } }) => MEMBERS.map(participantRow).find((p) => p.participantId === where.participantId) ?? null) },
    participant: { findMany: jest.fn<any>().mockResolvedValue([]), findFirst: jest.fn<any>().mockResolvedValue(null) },
    message: { findFirst: jest.fn<any>().mockResolvedValue(null), create: jest.fn<any>().mockResolvedValue({}) },
    $transaction: jest.fn<any>(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
  };
  return { prisma, written };
}

async function leave(world: ReturnType<typeof makeWorld>, userId: string) {
  const handlers: Record<string, (...args: any[]) => any> = {};
  const socket = {
    id: `socket-${userId}`,
    on: jest.fn((event: string, fn: (...args: any[]) => any) => { handlers[event] = fn; }),
    emit: jest.fn<any>(),
    to: jest.fn<any>().mockReturnValue({ emit: jest.fn<any>() }),
    leave: jest.fn<any>(),
    rooms: new Set<string>([`socket-${userId}`, `call:${CALL_ID}`]),
    data: {},
  };
  const io = withLocalRooms({
    to: jest.fn<any>().mockReturnValue({ emit: jest.fn<any>() }),
    in: jest.fn<any>().mockReturnValue({ fetchSockets: jest.fn<any>().mockResolvedValue([]), socketsLeave: jest.fn<any>() }),
  });
  const prisma = world.prisma as unknown as PrismaClient;
  const handler = new CallEventsHandler(prisma, new CallService(prisma));
  const missed = jest.spyOn(handler, 'handleMissedCall').mockResolvedValue(undefined);
  handler.setupCallEvents(socket as any, io as any, () => userId, () => ({ id: userId, isAnonymous: false }));
  await handlers[CALL_EVENTS.LEAVE]({ callId: CALL_ID });
  handler.destroy();
  return { missed };
}

describe('call:leave avant la réponse SDP, sur un duo (#23556)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('l’appelé qui a décroché puis quitte : `ended`, et handleMissedCall appelé 0 fois', async () => {
    const world = makeWorld();
    const { missed } = await leave(world, CALLEE);
    expect(world.written).toEqual({ status: 'ended', endReason: 'completed' });
    expect(missed).toHaveBeenCalledTimes(0);
  });

  it('contrôle — l’initiateur qui annule : `missed`, et handleMissedCall appelé une fois', async () => {
    const world = makeWorld();
    const { missed } = await leave(world, CALLER);
    expect(world.written).toEqual({ status: 'missed', endReason: 'missed' });
    expect(missed).toHaveBeenCalledTimes(1);
  });
});
