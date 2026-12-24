/**
 * #26334 — ce qui arrive APRÈS l'échéance se tait. Whisper et la traduction
 * finissent parfois une minute après l'envoi ; dans une conversation réglée sur
 * une minute, la transcription et la piste traduite d'un message échu repartaient
 * à toute la room.
 *
 * Un VRAI manager, comme `sibling-channels-history-floor.test.ts`. La pièce
 * enrichie, que ce harnais double, a son témoin dans
 * `__tests__/unit/message-lifetime/late-deliveries.test.ts`.
 *
 * @jest-environment node
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';

import { getIoState } from './helpers/message-new-parity-mocks';
import { makePrisma, makeTranslationService } from './helpers/message-new-parity-fixtures';
import { MeeshySocketIOManager } from '../MeeshySocketIOManager';

const CONV = 'cccccccccccccccccccccccc';
const MSG = 'dddddddddddddddddddddddd';
const past = () => new Date(Date.now() - 1000);
const soon = () => new Date(Date.now() + 60_000);

const host = {
  id: 'p-host', userId: 'u-host', isActive: true, conversationId: CONV, role: 'creator', joinedAt: new Date(0),
  shareLinkId: null, historyVisibleFrom: null, permissions: null, anonymousSession: null, user: { role: 'USER' },
};

const CHANNELS = [
  ['transcription:ready', SERVER_EVENTS.TRANSCRIPTION_READY, '_handleTranscriptionReady', { taskId: 't', messageId: MSG, attachmentId: 'a', transcription: { id: 'tr', text: 'le code est 4417', language: 'fr', segments: [] } }],
  ['audio:translation-ready', SERVER_EVENTS.AUDIO_TRANSLATION_READY, '_handleAudioTranslationReady', { messageId: MSG, attachmentId: 'a', language: 'en', translatedAudio: { transcription: 'the code is 4417', url: 'https://x/en.mp3' } }],
] as const;

describe('ce que le traitement rend trop tard', () => {
  let sent: string[];
  let manager: MeeshySocketIOManager;
  let prisma: ReturnType<typeof makePrisma>;

  beforeEach(async () => {
    jest.clearAllMocks();
    sent = [];
    const target: unknown = { to: () => target, except: () => target, emit: (event: string) => { sent.push(event); } };
    getIoState().to.mockImplementation((() => target) as never);
    prisma = makePrisma();
    prisma.participant.findMany = jest.fn(async () => [host]);
    prisma.conversationShareLink = { findMany: async () => [] };
    manager = new MeeshySocketIOManager({} as never, prisma as never, makeTranslationService() as never);
    await manager.initialize();
  });

  it.each(CHANNELS)('%s ne part plus pour un message échu, et part encore avant', async (_name, event, handler, payload) => {
    const deliver = async (lifetimeEndsAt: Date | null) => {
      sent = [];
      prisma.message.findUnique = jest.fn(async () => ({
        conversationId: CONV, createdAt: new Date(0), replyToId: null, lifetimeEndsAt, attachments: [{ isViewOnce: false, isBlurred: false, effectFlags: 0 }],
      }));
      await (manager as unknown as Record<string, (data: unknown) => Promise<void>>)[handler](payload);
      return sent.includes(event);
    };
    expect(await deliver(past())).toBe(false);
    expect(await deliver(soon())).toBe(true);
    expect(await deliver(null)).toBe(true);
  });
});
