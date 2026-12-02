import { describe, expect, test } from 'bun:test';

import { mount, push, windowClient } from '@/test-support/sw-push-harness';

import type { DeliveryReceiptCredential } from './delivery-receipt-credential';
import {
  NOTIFICATION_TELEMETRY_DB_NAME,
  NOTIFICATION_TELEMETRY_KEY,
  NOTIFICATION_TELEMETRY_STORE_NAME,
} from './notification-telemetry';

/**
 * LE PUSH D'UN AUTRE COMPTE N'AGIT JAMAIS SOUS LE COMPTE ACTIF (#21304,
 * jumelle web de #21300). La passerelle nomme le destinataire de tout push FCM
 * (`data.recipientUserId`, #13567) ; la page pose, à côté du crédential, le
 * compte qu'il représente. Quand les deux diffèrent, le worker montre la
 * bannière mais ne consomme rien sous l'identité active : ni accusé de remise,
 * ni télémétrie, ni réponse « Je vais bien », ni refus d'appel — et son
 * toucher n'ouvre jamais la conversation du destinataire dans la session d'un
 * autre : un onglet ouvert reçoit l'adresse ET le destinataire (la page
 * bascule, `push-tap-account.ts`), un onglet neuf s'ouvre sur la liste.
 */

const alice: DeliveryReceiptCredential = {
  apiBase: 'https://gate.meeshy.me',
  credential: { kind: 'registered', token: 'jwt-alice' },
  userId: 'a1',
};

const message = (extra: Record<string, unknown> = {}) => ({
  notification: { title: 'Awa', body: 'Bonjour' },
  data: { notificationId: '0123456789abcdef01234567', conversationId: 'conv-b', messageId: 'msg-1', type: 'new_message', ...extra },
});

const click = (data: Record<string, unknown>, action = '') => ({
  notification: { data, close: () => undefined },
  action,
});

const telemetry = (worker: ReturnType<typeof mount>): unknown =>
  worker.idb.peek(NOTIFICATION_TELEMETRY_DB_NAME, NOTIFICATION_TELEMETRY_STORE_NAME, NOTIFICATION_TELEMETRY_KEY) ?? [];

describe('la bannière d’un autre compte (#21304)', () => {
  test('elle se montre, et emporte son destinataire jusqu’au toucher', async () => {
    const worker = mount({ credential: alice });
    await worker.dispatch('push', push(message({ recipientUserId: 'b2' })));
    expect(worker.shown.length).toBe(1);
    expect(worker.shown[0]?.options['data']).toMatchObject({ recipientUserId: 'b2', conversationId: 'conv-b' });
  });

  test('aucun accusé de remise ne part sous le crédential du compte actif', async () => {
    const worker = mount({ credential: alice });
    await worker.dispatch('push', push(message({ recipientUserId: 'b2' })));
    expect(worker.deliveries).toEqual([]);
  });

  test('aucune réception n’est notée dans la file que le compte actif versera', async () => {
    const worker = mount({ credential: alice });
    await worker.dispatch('push', push(message({ recipientUserId: 'b2' })));
    expect(telemetry(worker)).toEqual([]);
  });

  test('le push du compte actif accuse sa remise comme avant', async () => {
    const worker = mount({ credential: alice });
    await worker.dispatch('push', push(message({ recipientUserId: 'a1' })));
    expect(worker.deliveries.length).toBe(1);
  });

  test('un push sans destinataire (passerelle antérieure) accuse comme avant', async () => {
    const worker = mount({ credential: alice });
    await worker.dispatch('push', push(message()));
    expect(worker.deliveries.length).toBe(1);
  });

  test('un crédential écrit avant ce lot (sans compte) ne consomme pas un push qui nomme son destinataire', async () => {
    const worker = mount({ credential: { apiBase: alice.apiBase, credential: alice.credential } });
    await worker.dispatch('push', push(message({ recipientUserId: 'a1' })));
    expect(worker.deliveries).toEqual([]);
  });
});

describe('le toucher d’un autre compte (#21304)', () => {
  test('onglet ouvert : l’adresse ET le destinataire lui sont remis, sans écrire ni décrocher', async () => {
    const ouvert = windowClient('hidden');
    const worker = mount({ credential: alice, clients: [ouvert] });
    await worker.dispatch(
      'notificationclick',
      click({ notificationId: '0123456789abcdef01234567', conversationId: 'conv-b', type: 'new_message', recipientUserId: 'b2' }, 'reply'),
    );
    expect(ouvert.messages).toEqual([
      {
        type: 'NOTIFICATION_CLICKED',
        url: '/c/conv-b',
        data: { notificationId: '0123456789abcdef01234567', conversationId: 'conv-b', type: 'new_message', recipientUserId: 'b2' },
      },
    ]);
    expect(telemetry(worker)).toEqual([]);
  });

  test('aucun onglet : l’application s’ouvre sur la liste, jamais sur la conversation du destinataire', async () => {
    const worker = mount({ credential: alice });
    await worker.dispatch('notificationclick', click({ conversationId: 'conv-b', type: 'new_message', recipientUserId: 'b2' }));
    expect(worker.opened).toEqual(['/chats']);
  });

  test('« Je vais bien » d’un autre compte ne répond pas sous le compte actif', async () => {
    const worker = mount({ credential: alice });
    await worker.dispatch('notificationclick', click({ type: 'wellness_check', recipientUserId: 'b2' }, 'wellness-ok'));
    expect(worker.deliveries).toEqual([]);
  });

  test('« Refuser » l’appel d’un autre compte ne raccroche pas sous le compte actif', async () => {
    const worker = mount({ credential: alice });
    await worker.dispatch('notificationclick', click({ type: 'call', callId: 'call-1', conversationId: 'conv-b', recipientUserId: 'b2' }, 'decline'));
    expect(worker.deliveries).toEqual([]);
  });

  test('le toucher du compte actif ouvre sa conversation comme avant', async () => {
    const worker = mount({ credential: alice });
    await worker.dispatch('notificationclick', click({ conversationId: 'conv-a', type: 'new_message', recipientUserId: 'a1' }));
    expect(worker.opened).toEqual(['/c/conv-a']);
  });
});
