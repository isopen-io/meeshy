import { describe, expect, test } from 'bun:test';

import { TALKIE_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/talkie-event-names';

import { bindTalkieSender } from './talkie-sender';
import { harness, PROCHE, settle, TALKIE_ID } from './talkie-sender.test-support';

/**
 * #17252 — une prise de parole en direct dont aucun fragment n’atteint un
 * destinataire présent est signalée : `talkie:ended` `joined: false` en direct
 * arrête le micro et dit « non reçu », sans copie vocale. `joined: true` et
 * `waking` sont inchangés.
 */

const endedPayload = (joined: boolean, reason = 'cut') => ({
  talkieId: TALKIE_ID,
  fromUserId: 'me',
  toUserId: PROCHE,
  reason,
  endedAt: '2026-11-07T10:00:30.000Z',
  joined,
});

describe('#17252 — direct non reçu', () => {
  test('ended direct joined:false pendant la parole : micro arrêté, repos, « non reçu », aucune copie, aucun talkie:end', async () => {
    const h = harness();
    bindTalkieSender({ socket: h.wire.socket, sender: h.sender });
    h.sender.press(PROCHE);
    await settle();
    h.capture.push(5);
    h.wire.fire(TALKIE_SERVER_EVENTS.TALKIE_ENDED, endedPayload(false));
    await settle();

    expect(h.capture.stopped()).toBe(1);
    expect(h.sender.store.getState().phase).toEqual({ kind: 'idle' });
    expect(h.outcomes).toEqual(['not-received']);
    expect(h.copies).toEqual([]);
    expect(h.ends()).toEqual([]);
  });

  test('ended direct joined:true : micro arrêté, pas de « non reçu », aucune copie', async () => {
    const h = harness();
    bindTalkieSender({ socket: h.wire.socket, sender: h.sender });
    h.sender.press(PROCHE);
    await settle();
    h.capture.push(5);
    h.wire.fire(TALKIE_SERVER_EVENTS.TALKIE_ENDED, endedPayload(true));
    await settle();

    expect(h.capture.stopped()).toBe(1);
    expect(h.sender.store.getState().phase).toEqual({ kind: 'idle' });
    expect(h.outcomes).toEqual(['failed']);
    expect(h.copies).toEqual([]);
  });

  test('waking joined:false après relâcher : la copie vocale part, inchangée', async () => {
    const h = harness({
      ack: () => Promise.resolve({ success: true, data: { talkieId: TALKIE_ID, maxDurationMs: 30_000, maxChunkBytes: 16_384, delivery: 'waking' } }),
    });
    bindTalkieSender({ socket: h.wire.socket, sender: h.sender });
    h.sender.press(PROCHE);
    await settle();
    h.capture.push(10);
    await h.sender.release();
    h.wire.fire(TALKIE_SERVER_EVENTS.TALKIE_ENDED, endedPayload(false, 'sender'));
    await settle();

    expect(h.copies).toHaveLength(1);
    expect(h.outcomes).toEqual(['voice']);
  });

  test('waking joined:true après relâcher : aucune copie, inchangé', async () => {
    const h = harness({
      ack: () => Promise.resolve({ success: true, data: { talkieId: TALKIE_ID, maxDurationMs: 30_000, maxChunkBytes: 16_384, delivery: 'waking' } }),
    });
    bindTalkieSender({ socket: h.wire.socket, sender: h.sender });
    h.sender.press(PROCHE);
    await settle();
    h.capture.push(10);
    await h.sender.release();
    h.wire.fire(TALKIE_SERVER_EVENTS.TALKIE_ENDED, endedPayload(true, 'sender'));
    await settle();

    expect(h.copies).toEqual([]);
    expect(h.outcomes).toEqual([]);
  });
});
