import { afterEach, describe, expect, test } from 'bun:test';

import type { Message } from '@/lib/api/types';
import { resetEphemeralReception } from '@/lib/view/ephemeral-reception';

import { suggestedReplyDeadlineOf } from './deadline';

const NOW = Date.parse('2026-12-26T10:00:00Z');

const message = (over: Partial<Message> = {}): Message =>
  ({ id: 'm1', senderId: 'u-awa', isViewOnce: false, ...over }) as unknown as Message;

afterEach(() => resetEphemeralReception());

describe('l’échéance remise aux réponses suggérées', () => {
  test('un éphémère dont l’échéance est servie meurt à cet instant', () => {
    const expiresAt = new Date(NOW + 30_000);
    expect(suggestedReplyDeadlineOf(message({ ephemeralDuration: 30, expiresAt }), false, NOW)).toBe(NOW + 30_000);
  });

  test('un message ordinaire n’a pas d’échéance', () => {
    expect(suggestedReplyDeadlineOf(message(), false, NOW)).toBeNull();
  });
});
