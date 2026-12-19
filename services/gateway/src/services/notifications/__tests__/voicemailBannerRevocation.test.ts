/**
 * Une messagerie d'appel manqué (#21180) arrive sur un appareil qui ne route pas
 * encore `voicemail` sous le type `new_message` (`PUSH_TYPE_FALLBACKS`) : Android
 * et la coque la posent donc sous l'index de sa CONVERSATION. Sa révocation
 * (message retiré, éphémère échu, conversation lue ailleurs, blocage) doit le
 * dire dans la même langue, sinon la bannière survit au retrait.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

import { buildNotificationRevocationPushes } from '../notificationRevocationPush';
import { partialConversationBanners } from '../partialConversationBanners';
import type { RetractedNotification } from '../retractedNotifications';

const ALICE = '64a000000000000000000001';
const DIRECT = '507f1f77bcf86cd799439022';
const N1 = '64d000000000000000000001';
const N2 = '64d000000000000000000002';

const row = (overrides: Partial<RetractedNotification> & Pick<RetractedNotification, 'id'>): RetractedNotification => ({
  userId: ALICE,
  conversationId: DIRECT,
  type: 'voicemail',
  pushSent: true,
  ...overrides,
});

type Command = Record<string, any>;

const emptyLedger = () => {
  const runCommand = jest.fn(async (_command: Command): Promise<unknown> => ({ cursor: { firstBatch: [] } }));
  return { ledger: { $runCommandRaw: runCommand }, runCommand };
};

describe('révocation de la bannière d’une messagerie d’appel manqué (#21180)', () => {
  it('se dit arrivage de message, le type sous lequel l’appareil a posé la bannière', () => {
    const [push] = buildNotificationRevocationPushes([row({ id: N1 })]);

    expect(push.payload.data).toEqual({
      type: 'notification_revoked',
      notificationIds: N1,
      conversationIds: DIRECT,
      types: 'new_message',
    });
  });

  it('garde le type de toute autre ligne', () => {
    const [push] = buildNotificationRevocationPushes([row({ id: N1, type: 'message_reaction' }), row({ id: N2, type: 'new_message' })]);

    expect(push.payload.data.types).toBe('message_reaction,new_message');
  });

  it('compte une messagerie retirée parmi les bannières de conversation à recomposer', async () => {
    const { ledger, runCommand } = emptyLedger();

    await partialConversationBanners(ledger, [row({ id: N1 })]);

    expect(runCommand).toHaveBeenCalledTimes(1);
  });

  it('voit une messagerie encore non lue comme une bannière qui reste dans le fil', async () => {
    const { ledger, runCommand } = emptyLedger();

    await partialConversationBanners(ledger, [row({ id: N1, type: 'new_message' })]);

    const [command] = runCommand.mock.calls[0];
    expect(command.pipeline[0].$match.type.$in).toEqual(expect.arrayContaining(['new_message', 'message_reply', 'voicemail']));
  });
});
