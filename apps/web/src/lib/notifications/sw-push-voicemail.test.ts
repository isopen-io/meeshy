import { describe, expect, test } from 'bun:test';

import { THREAD_ANCHOR_PARAM } from '@/lib/view/thread-anchor';

import type { DeliveryReceiptCredential } from './delivery-receipt-credential';
import { banner, mount, push } from '@/test-support/sw-push-harness';

/**
 * LE SERVICE WORKER RECONNAÎT UNE MESSAGERIE D'APPEL MANQUÉ (#21239). Le
 * navigateur et la coque partagent ce worker : un push `voicemail` y accuse sa
 * remise, porte « Répondre », et son toucher ouvre le fil SUR le vocal.
 */

const registered: DeliveryReceiptCredential = {
  apiBase: 'https://gate.meeshy.me',
  credential: { kind: 'registered', token: 'jwt-abc' },
};

const voicemail = (extra: Record<string, unknown> = {}) =>
  banner({ notificationId: 'n-vm', conversationId: 'conv-1', messageId: 'msg-vm', type: 'voicemail', replyActionLabel: 'Répondre', ...extra });

const click = (data: Record<string, unknown>) => ({ action: '', notification: { data, close: () => undefined } });

describe('un push `voicemail` reçu par le worker', () => {
  test('accuse la remise du message, comme un `new_message`', async () => {
    const worker = mount({ credential: registered });
    await worker.dispatch('push', push(voicemail()));
    expect(worker.deliveries.map((delivery) => [delivery.url, delivery.init['body']])).toEqual([
      ['https://gate.meeshy.me/api/v1/conversations/conv-1/receipts', JSON.stringify({ type: 'delivered', messageIds: ['msg-vm'] })],
    ]);
  });

  test('porte « Répondre »', async () => {
    const worker = mount();
    await worker.dispatch('push', push(voicemail()));
    expect(worker.shown[0]?.options['actions']).toEqual([{ action: 'reply', title: 'Répondre' }]);
  });

  test('garde le message à ouvrir sur la bannière, et le toucher ouvre le fil sur le vocal', async () => {
    const worker = mount();
    await worker.dispatch('push', push(voicemail()));
    const data = worker.shown[0]?.options['data'] as Record<string, unknown>;
    expect(data['messageId']).toBe('msg-vm');
    await worker.dispatch('notificationclick', click(data));
    expect(worker.opened).toEqual([`/c/conv-1?${THREAD_ANCHOR_PARAM}=msg-vm`]);
  });

  test('un `new_message` replié par la passerelle s’ouvre comme avant, sans ancre', () => {
    const worker = mount();
    expect(worker.exports.pushTargetUrl({ type: 'new_message', conversationId: 'conv-1', messageId: 'msg-vm' })).toBe('/c/conv-1');
  });
});
