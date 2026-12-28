/**
 * CallEventsHandler — `call:toggle-screen` (#8063, partage d'écran).
 *
 * Le partage d'écran voyage sur la MÊME diffusion que la caméra et le micro :
 * `call:media-toggled` avec `mediaType: 'screen'`. Relevé des consommateurs
 * avant d'élargir : le décodeur web (`decodeMediaToggled`) rend `null` pour
 * tout `mediaType` hors `audio`/`video`, iOS tombe dans `default: break` — la
 * valeur neuve est INERTE pour les clients déjà publiés.
 *
 * Le partage n'écrit PAS `isVideoEnabled` : c'est un état de diffusion, pas la
 * caméra — le rendre persistant ferait croire, à un pair qui rejoint, que la
 * caméra est allumée.
 */

import { jest, describe, it, expect, beforeEach } from '@jest/globals';

jest.mock('../../../services/CallService', () => ({
  ...(jest.requireActual('../../../services/CallService') as object),
  CallService: jest.fn(),
}));

jest.mock('../../../services/notifications/NotificationService', () => ({
  NotificationService: jest.fn(),
}));

jest.mock('../../../services/PushNotificationService', () => ({
  PushNotificationService: jest.fn(),
}));

jest.mock('../../../middleware/validation', () => ({
  validateSocketEvent: jest.fn(),
  isValidationFailure: jest.fn((r: { success: boolean }) => !r.success),
}));

jest.mock('../../../utils/socket-rate-limiter', () => {
  const { limiterModuleDouble } = require('../../helpers/socket-rate-limiter-double');
  return limiterModuleDouble({
    actual: jest.requireActual('../../../utils/socket-rate-limiter'),
    probes: { allowed: jest.fn() },
    module: { checkSocketRateLimit: jest.fn<() => Promise<boolean>>().mockResolvedValue(true) },
  });
});

jest.mock('../../../utils/logger', () => ({
  logger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import { CallEventsHandler } from '../../../socketio/CallEventsHandler';
import { CALL_EVENTS } from '@meeshy/shared/types/video-call';
import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events';
import { validateSocketEvent } from '../../../middleware/validation';
import { socketMediaToggleSchema } from '../../../validation/call-schemas';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { withCallRoster } from '../../helpers/call-roster-double';

const VALID_CALL_ID = '507f1f77bcf86cd799439011';
const VALID_CONV_ID = '507f1f77bcf86cd799439012';
const USER_ID = 'user-sharer-abc';

function makePrisma() {
  return {
    callSession: { findUnique: jest.fn<any>().mockResolvedValue({ conversationId: VALID_CONV_ID, startedAt: new Date(Date.now() - 60_000) }) },
    callCaptureEvent: { findFirst: jest.fn<any>().mockResolvedValue(null), create: jest.fn<any>().mockResolvedValue({}) },
    participant: { findFirst: jest.fn<any>().mockResolvedValue({ id: 'participant-1', displayName: 'Karim' }), findMany: jest.fn<any>().mockResolvedValue([]) },
    message: {
      findFirst: jest.fn<any>().mockResolvedValue(null),
      create: jest.fn<any>().mockImplementation(async ({ data }: any) => ({ id: 'notice-1', createdAt: new Date(), ...data })),
      updateMany: jest.fn<any>().mockResolvedValue({ count: 0 }),
    },
    conversation: { count: jest.fn<any>().mockResolvedValue(0), findUnique: jest.fn<any>().mockResolvedValue({ deletedAt: null }), update: jest.fn<any>() },
  } as unknown as PrismaClient;
}

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

function makeSocket() {
  const handlers: Record<string, (...args: any[]) => any> = {};
  const directEmit = jest.fn<any>();
  const socketRoomEmit = jest.fn<any>();
  const socket = {
    id: 'socket-screen-1',
    on: jest.fn((event: string, fn: (...args: any[]) => any) => {
      handlers[event] = fn;
    }),
    emit: directEmit,
    to: jest.fn().mockReturnValue({ emit: socketRoomEmit }),
    data: {},
  };
  const io = { to: jest.fn().mockReturnValue({ emit: jest.fn() }) };
  return { socket, io, handlers, directEmit, socketRoomEmit };
}

function makeCallService() {
  return {
    updateParticipantMedia: jest.fn<any>().mockResolvedValue(undefined),
    getCallSession: jest.fn<any>().mockResolvedValue({
      participants: [{ participantId: 'participant-1', leftAt: null, participant: { userId: USER_ID } }],
    }),
  } as any;
}

async function toggle(event: string, enabled: boolean, lastKind: string | null = null) {
  const callService = makeCallService();
  const { socket, io, handlers, socketRoomEmit, directEmit } = makeSocket();
  const prisma = makePrisma();
  (prisma as any).callCaptureEvent.findFirst.mockResolvedValue(lastKind === null ? null : { kind: lastKind });
  const handler = new CallEventsHandler(...withCallRoster(prisma, callService));
  handler.setupCallEvents(socket as any, io as any, () => USER_ID);
  await handlers[event]({ callId: VALID_CALL_ID, enabled });
  await settle();
  await settle();
  return {
    callService, socket, socketRoomEmit, directEmit,
    noticeCreate: (prisma as any).message.create as jest.Mock,
    journalKinds: ((prisma as any).callCaptureEvent.create as jest.Mock).mock.calls.map((c: any) => c[0].data.kind),
  };
}

const toggleScreen = (enabled: boolean, lastKind: string | null = null) => toggle(CALL_EVENTS.TOGGLE_SCREEN, enabled, lastKind);

describe('CallEventsHandler — call:toggle-screen', () => {
  beforeEach(() => {
    (validateSocketEvent as jest.MockedFunction<any>).mockReturnValue({ success: true });
  });

  it('shares the contract name with the client event map', () => {
    expect(CALL_EVENTS.TOGGLE_SCREEN).toBe('call:toggle-screen');
    expect(CLIENT_EVENTS.CALL_TOGGLE_SCREEN).toBe('call:toggle-screen');
  });

  it('broadcasts call:media-toggled with mediaType screen to the other participants only', async () => {
    const { socket, socketRoomEmit, directEmit } = await toggleScreen(true);

    expect(socket.to).toHaveBeenCalledWith(expect.stringContaining(VALID_CALL_ID));
    expect(socketRoomEmit).toHaveBeenCalledWith(CALL_EVENTS.MEDIA_TOGGLED, {
      callId: VALID_CALL_ID,
      participantId: 'participant-1',
      userId: USER_ID,
      mediaType: 'screen',
      enabled: true,
    });
    expect(directEmit).not.toHaveBeenCalled();
  });

  it('broadcasts the stop too, so the peers give the stage back to the camera', async () => {
    const { socketRoomEmit } = await toggleScreen(false);

    expect(socketRoomEmit).toHaveBeenCalledWith(
      CALL_EVENTS.MEDIA_TOGGLED,
      expect.objectContaining({ mediaType: 'screen', enabled: false })
    );
  });

  it('never writes the camera flag: sharing the screen is not turning the camera on', async () => {
    const { callService } = await toggleScreen(true);

    expect(callService.updateParticipantMedia).not.toHaveBeenCalled();
  });
});

describe('socketMediaToggleSchema — screen', () => {
  it('accepts the screen media type tolerated on the wire', () => {
    const parsed = socketMediaToggleSchema.safeParse({ callId: VALID_CALL_ID, enabled: true, mediaType: 'screen' });

    expect(parsed.success).toBe(true);
  });

  it('#24124 — writes « Karim a partagé son écran » into the journal AND the conversation when the share starts', async () => {
    const started = await toggleScreen(true);

    const data = (started.noticeCreate.mock.calls[0][0] as { data: Record<string, any> }).data;
    expect(data).toMatchObject({ conversationId: VALID_CONV_ID, senderId: 'participant-1', messageType: 'system', content: 'Karim a partagé son écran' });
    expect(data.metadata).toMatchObject({ kind: 'call-action', action: 'screen-share', callId: VALID_CALL_ID });
    expect(started.journalKinds).toEqual(['screen-share-started']);
  });

  it('#24124 — writes « Karim a arrêté le partage d’écran » when a running share stops', async () => {
    const stopped = await toggleScreen(false, 'screen-share-started');

    const data = (stopped.noticeCreate.mock.calls[0][0] as { data: Record<string, any> }).data;
    expect(data.content).toBe('Karim a arrêté le partage d’écran');
    expect(data.metadata).toMatchObject({ action: 'screen-share-stopped' });
    expect(stopped.journalKinds).toEqual(['screen-share-stopped']);
  });

  it('#24130 — a share re-announced to an arriving peer writes nothing twice', async () => {
    const again = await toggleScreen(true, 'screen-share-started');

    expect(again.journalKinds).toEqual([]);
    expect(again.noticeCreate).not.toHaveBeenCalled();
  });

  it('#24130 — the microphone and the camera go to the call journal, never to the conversation', async () => {
    const mic = await toggle(CALL_EVENTS.TOGGLE_AUDIO, false);
    const cam = await toggle(CALL_EVENTS.TOGGLE_VIDEO, true);

    expect(mic.journalKinds).toEqual(['audio-off']);
    expect(cam.journalKinds).toEqual(['video-on']);
    expect(mic.noticeCreate).not.toHaveBeenCalled();
    expect(cam.noticeCreate).not.toHaveBeenCalled();
  });
});
