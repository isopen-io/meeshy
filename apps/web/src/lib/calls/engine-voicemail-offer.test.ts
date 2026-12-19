import { afterEach, describe, expect, test } from 'bun:test';

import { DIRECT, harness } from '@/test-support/call-engine-harness';

import { resetCallTransportForTests } from './call-transport';
import { OUTGOING_RING_TIMEOUT_MS } from './engine';
import { VOICEMAIL_OFFER_MS, voicemailOfferOf } from './voicemail-offer';

/**
 * **L'ÉCRAN DE FIN TIENT L'OFFRE DIX SECONDES** (#21180) — un appel 1:1 sortant
 * resté sans réponse garde son écran de fin le temps de « Laisser un message »,
 * puis s'efface seul comme tout écran de fin.
 */

afterEach(() => resetCallTransportForTests());

describe('l’écran de fin d’un appel sans réponse (#21180)', () => {
  test('il offre la messagerie et tient dix secondes, puis s’efface', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.advance(OUTGOING_RING_TIMEOUT_MS);
    const ended = h.call();
    expect(ended === null ? null : voicemailOfferOf(ended)).toEqual({ callId: 'call-1', conversationId: 'c-1' });
    h.advance(VOICEMAIL_OFFER_MS - 1);
    expect(h.call()?.phase.kind).toBe('ended');
    h.advance(1);
    expect(h.call()).toBeNull();
  });
});
