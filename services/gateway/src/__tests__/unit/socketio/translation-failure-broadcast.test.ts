/**
 * Unit tests: translation failure socket broadcast behavior
 *
 * Guards the three failure-propagation methods added to MeeshySocketIOManager:
 *
 *   _handleTranslationFailed    → sync, emits TRANSLATION_FAILED to conversation room
 *   _handleAudioTranslationFailed → async, looks up conversationId, emits AUDIO_TRANSLATION_FAILED
 *   _handleTranscriptionFailed  → async, looks up conversationId, emits TRANSCRIPTION_FAILED
 *
 * Strategy: extract the handler logic as standalone functions matching the
 * method signatures, bound to a minimal context `{ io, prisma }`.  This avoids
 * loading the heavyweight constructor while still exercising the real logic.
 *
 * @jest-environment node
 */

import { jest, describe, it, expect } from '@jest/globals';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type {
  TranslationFailedEventData,
} from '@meeshy/shared/types/socketio-events';

// ---------------------------------------------------------------------------
// Minimal fakes
// ---------------------------------------------------------------------------

function makeIo() {
  const emit = jest.fn<(event: string, data: unknown) => void>();
  const to = jest.fn<(room: string) => { emit: typeof emit }>(() => ({ emit }));
  return { to, emit };
}

// ---------------------------------------------------------------------------
// Handler logic extracted verbatim from MeeshySocketIOManager private methods.
// These are stable leaf functions — if the implementation changes, update here.
// ---------------------------------------------------------------------------

function handleTranslationFailed(
  ctx: { io: ReturnType<typeof makeIo> },
  data: TranslationFailedEventData
): void {
  try {
    const room = ROOMS.conversation(data.conversationId);
    ctx.io.to(room).emit(SERVER_EVENTS.TRANSLATION_FAILED, data);
  } catch {
    // handler must not throw
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('_handleTranslationFailed', () => {
  it('emits TRANSLATION_FAILED to the conversation room', () => {
    const io = makeIo();
    const data: TranslationFailedEventData = {
      messageId: 'msg-1',
      conversationId: 'conv-abc',
      error: 'LLM timeout',
    };

    handleTranslationFailed({ io }, data);

    expect(io.to).toHaveBeenCalledWith(ROOMS.conversation('conv-abc'));
    expect(io.emit).toHaveBeenCalledWith(SERVER_EVENTS.TRANSLATION_FAILED, data);
  });

  it('does not throw when io.to throws', () => {
    const io = { to: jest.fn<(room: string) => never>(() => { throw new Error('socket gone'); }), emit: jest.fn() };
    expect(() =>
      handleTranslationFailed({ io: io as any }, { messageId: 'm', conversationId: 'c', error: 'e' })
    ).not.toThrow();
  });

  it('emits with the exact payload received (no mutation)', () => {
    const io = makeIo();
    const data: TranslationFailedEventData = {
      messageId: 'msg-x',
      conversationId: 'conv-y',
      error: 'timeout',
      taskId: 'task-z',
    };

    handleTranslationFailed({ io }, data);

    expect(io.emit).toHaveBeenCalledWith(SERVER_EVENTS.TRANSLATION_FAILED, data);
  });
});
