import { describe, expect, test } from 'bun:test';

import { TALKIE_FRAGMENT_MS } from './talkie-sender';
import { harness, PROCHE, settle, TALKIE_ID } from './talkie-sender.test-support';

/**
 * #17253 — LA VOIX ARRIVE EN MOINS DE 250 MS APRÈS L'APPUI (p50, Wi-Fi, deux
 * appareils réels). Le web alignait ses fragments sur ~250 ms et attendait un
 * fragment entier avant de rien émettre : le premier son attendait donc au
 * moins un fragment complet. Attendu : un fragment de ~120 ms comme iOS et
 * Android, et un PREMIER fragment court dès la première trame AAC (~21 ms),
 * les suivants reprenant le rythme de 120 ms.
 */

describe('#17253 — le premier fragment du web', () => {
  test('la cadence des fragments est de 120 ms, comme iOS et Android', () => {
    expect(TALKIE_FRAGMENT_MS).toBe(120);
  });

  test('une seule trame de 21 ms émet déjà le premier fragment, numéroté 0', async () => {
    const h = harness();
    h.sender.press(PROCHE);
    await settle();

    h.capture.push(1, 200, 21);

    const sent = h.chunks();
    expect(sent.map((c) => c.seq)).toEqual([0]);
    expect(sent[0]?.talkieId).toBe(TALKIE_ID);
    expect(sent[0]?.data.byteLength).toBe(200);
    expect(sent[0]?.capturedAt).toBe(1_000);
  });

  test('après le premier fragment court, le suivant n’attend que 120 ms de voix', async () => {
    const h = harness();
    h.sender.press(PROCHE);
    await settle();

    h.capture.push(1, 200, 21);
    expect(h.chunks().map((c) => c.seq)).toEqual([0]);

    // 5 trames de 21 ms = 105 ms : pas encore un fragment.
    h.capture.push(5, 200, 21);
    expect(h.chunks().map((c) => c.seq)).toEqual([0]);

    // La 6e trame porte le fragment à 126 ms : il part.
    h.capture.push(1, 200, 21);
    const sent = h.chunks();
    expect(sent.map((c) => c.seq)).toEqual([0, 1]);
    expect(sent[1]?.data.byteLength).toBe(6 * 200);
  });

  test('13 trames de 21 ms donnent un fragment court puis deux fragments de 120 ms', async () => {
    const h = harness();
    h.sender.press(PROCHE);
    await settle();

    h.capture.push(13, 200, 21);

    const sent = h.chunks();
    expect(sent.map((c) => c.seq)).toEqual([0, 1, 2]);
    expect(sent.map((c) => c.data.byteLength)).toEqual([200, 6 * 200, 6 * 200]);
  });

  test('une trame captée avant l’accusé part en fragment court dès l’ouverture', async () => {
    let open: (value: unknown) => void = () => undefined;
    const h = harness({ ack: () => new Promise((resolve) => (open = resolve)) });
    h.sender.press(PROCHE);
    await settle();

    h.capture.push(1, 200, 21);
    expect(h.chunks()).toEqual([]);

    open({ success: true, data: { talkieId: TALKIE_ID, maxDurationMs: 30_000, maxChunkBytes: 16_384 } });
    await settle();

    const sent = h.chunks();
    expect(sent.map((c) => c.seq)).toEqual([0]);
    expect(sent[0]?.data.byteLength).toBe(200);
    expect(sent[0]?.capturedAt).toBe(1_000);
  });
});
