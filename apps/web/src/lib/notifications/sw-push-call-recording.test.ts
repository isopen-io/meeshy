import { describe, expect, test } from 'bun:test';

import { CALL_RECORDING_ACCEPT_ACTION, CALL_RECORDING_ANSWER_MESSAGE, CALL_RECORDING_ASK_TYPE, CALL_RECORDING_REFUSE_ACTION } from '@/lib/calls/call-recording-away';
import { mount, windowClient } from '@/test-support/sw-push-harness';

/**
 * LA DEMANDE D'ACCORD D'ENREGISTREMENT, ONGLET MASQUÉ (#24264) — la page pose la notification, le worker ne
 * fait que porter le toucher à l'onglet ouvert. Fermer ne répond rien (fail-closed).
 */

const data = { type: CALL_RECORDING_ASK_TYPE, recordingId: 'rec-1' };
const click = (action = '') => ({ action, notification: { data, close: () => undefined } });

describe('toucher la notification d’accord d’enregistrement', () => {
  test('« Accepter » remet l’accord à l’onglet ouvert, SANS le mettre au premier plan', async () => {
    const client = windowClient('hidden');
    const worker = mount({ clients: [client] });
    await worker.dispatch('notificationclick', click(CALL_RECORDING_ACCEPT_ACTION));
    expect(client.focused).toBe(false);
    expect(client.messages).toEqual([{ type: CALL_RECORDING_ANSWER_MESSAGE, recordingId: 'rec-1', accepted: true }]);
  });

  test('« Refuser » remet le refus', async () => {
    const client = windowClient('hidden');
    const worker = mount({ clients: [client] });
    await worker.dispatch('notificationclick', click(CALL_RECORDING_REFUSE_ACTION));
    expect(client.messages).toEqual([{ type: CALL_RECORDING_ANSWER_MESSAGE, recordingId: 'rec-1', accepted: false }]);
  });

  test('plusieurs onglets ouverts : la réponse va à TOUS, seul celui qui porte la demande la retient', async () => {
    const other = windowClient('visible', 'https://meeshy.me/c/autre');
    const call = windowClient('hidden', 'https://meeshy.me/c/appel');
    const worker = mount({ clients: [other, call] });
    await worker.dispatch('notificationclick', click(CALL_RECORDING_ACCEPT_ACTION));
    const answer = { type: CALL_RECORDING_ANSWER_MESSAGE, recordingId: 'rec-1', accepted: true };
    expect(call.messages).toEqual([answer]);
    expect(other.messages).toEqual([answer]);
    expect([other.focused, call.focused]).toEqual([false, false]);
  });

  test('le corps met l’onglet au premier plan et ne répond rien', async () => {
    const client = windowClient('hidden');
    const worker = mount({ clients: [client] });
    await worker.dispatch('notificationclick', click());
    expect(client.focused).toBe(true);
    expect(client.messages).toEqual([]);
  });

  test('sans onglet ouvert, rien ne s’ouvre et rien ne répond', async () => {
    const worker = mount();
    await worker.dispatch('notificationclick', click(CALL_RECORDING_ACCEPT_ACTION));
    expect(worker.opened).toEqual([]);
  });

  test('fermer la notification n’envoie aucune réponse', async () => {
    const client = windowClient('hidden');
    const worker = mount({ clients: [client] });
    await worker.dispatch('notificationclose', { notification: { data, close: () => undefined } });
    expect(client.messages).toEqual([]);
  });
});
