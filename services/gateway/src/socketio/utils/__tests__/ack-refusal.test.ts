/**
 * C22 (#26658) — un refus par la socket porte le code qui dit quoi en faire.
 *
 * @jest-environment node
 */
import { describe, expect, it } from '@jest/globals';
import { ConflictError } from '../../../errors/custom-errors';
import { CLOSED_CONVERSATION_REACTION_ERROR } from '../../../services/ReactionService';
import { E2eeSignalChannelRequiredError } from '../../../services/e2ee/e2ee-signal-channel';
import { SocketMessageEditSchema } from '../../../validation/socket-event-schemas';
import { editRefusalAckCode, limitedAck, reactionFailureAck } from '../ack-refusal';

const MESSAGE_ID = '507f1f77bcf86cd799439011';

describe('les refus par la socket', () => {
  it.each([
    [new Error('Message not found'), 'MESSAGE_NOT_FOUND'],
    [new Error('Cannot react to a deleted message'), 'MESSAGE_NOT_FOUND'],
    [new Error('Invalid emoji format'), 'VALIDATION_ERROR'],
    [new Error('User is not a participant of this conversation'), 'FORBIDDEN'],
    [new Error(CLOSED_CONVERSATION_REACTION_ERROR), 'CONVERSATION_CLOSED'],
    [new ConflictError('trop', 'REACTION_LIMIT_REACHED'), 'REACTION_LIMIT_REACHED'],
    [new E2eeSignalChannelRequiredError(), new E2eeSignalChannelRequiredError().code],
    [Object.assign(new Error('db'), { code: 'P2024' }), 'INTERNAL_ERROR'],
    ['?', 'INTERNAL_ERROR'],
  ])('une réaction refusée par %s répond %s', (error, code) => {
    expect(reactionFailureAck(error, 'Failed')).toMatchObject({ success: false, code });
  });

  it('une limite dit combien attendre, jamais zéro', () => {
    expect(limitedAck('trop', 12_300)).toEqual({ success: false, error: 'trop', code: 'RATE_LIMITED', retryAfter: 13 });
    expect(limitedAck('trop', 0).retryAfter).toBe(1);
  });

  it.each([
    ['hidden-by-history', 'MESSAGE_NOT_FOUND'],
    ['conversation-closed', 'CONVERSATION_CLOSED'],
    ['minor-global', 'GLOBAL_ADULTS_ONLY'],
    ['end-to-end-encrypted', 'E2EE_PLAINTEXT_REFUSED'],
    ['edit-window-expired', 'FORBIDDEN'],
  ] as const)('une édition refusée (%s) répond %s', (reason, code) => {
    expect(editRefusalAckCode(reason)).toBe(code);
  });

  it('message:edit garde la langue déclarée et reste valide sans elle', () => {
    const edit = { messageId: MESSAGE_ID, content: 'Hello' };
    expect(SocketMessageEditSchema.parse({ ...edit, originalLanguage: 'en' })).toMatchObject({ originalLanguage: 'en' });
    expect(SocketMessageEditSchema.parse(edit)).not.toHaveProperty('originalLanguage');
    expect(SocketMessageEditSchema.safeParse({ ...edit, originalLanguage: 'une-langue-trop-longue' }).success).toBe(false);
  });
});
