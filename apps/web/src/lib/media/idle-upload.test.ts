import { describe, expect, test } from 'bun:test';

import { FakeXhr } from '@/test-support/fake-xhr';
import { failureOf, settle, until } from '@/test-support/kernel-bench';

import { idleUpload } from './idle-upload';

const TOTAL = 1_000;
const sending = async (idleMs: number, signal?: AbortSignal) => {
  const xhr = new FakeXhr();
  const sent = idleUpload(idleMs, '/part', { method: 'PUT', body: new Uint8Array(4), ...(signal === undefined ? {} : { signal }) }, () => xhr);
  await until('parti', () => xhr.opened !== null);
  return { xhr, sent };
};
const name = (error: unknown): unknown => (error instanceof Error ? error.name : error);

describe('un envoi figé s’arrête, un envoi lent jamais (#26492)', () => {
  test('aucun octet ne part : arrêté', async () => {
    const { xhr, sent } = await sending(30);
    expect(name(await failureOf(sent))).toBe('AbortError');
    expect(xhr.aborted).toBe(true);
  });

  test('des octets sont partis, puis plus rien : arrêté ; redire le même compte n’en est pas un', async () => {
    const { xhr, sent } = await sending(60);
    xhr.progress(100, TOTAL);
    const again = setInterval(() => xhr.progress(100, TOTAL), 10);
    expect(name(await failureOf(sent))).toBe('AbortError');
    clearInterval(again);
    expect(xhr.aborted).toBe(true);
  });

  test('des octets, lentement, bien au-delà du délai : il va au bout', async () => {
    const { xhr, sent } = await sending(150);
    for (let step = 1; step <= 20; step += 1) {
      await settle(20);
      xhr.progress(step * 50, TOTAL);
    }
    xhr.answer(200, '{"data":{}}');
    expect((await sent).status).toBe(200);
    expect(xhr.aborted).toBe(false);
  });

  /** Mesuré dans Chromium : le système prend plusieurs Mo d'un coup, et tout est « parti » bien avant d'arriver. */
  test('tout est remis au système : la réponse lui laisse le temps de l’envoyer', async () => {
    const { xhr, sent } = await sending(150);
    xhr.progress(32_768, 32_768);
    await settle(600);
    expect(xhr.aborted).toBe(false);
    xhr.answer(200, '{}');
    expect((await sent).status).toBe(200);
  });

  test('tout est parti vite, et la réponse ne vient pas : arrêté', async () => {
    const { xhr, sent } = await sending(30);
    xhr.progress(TOTAL, TOTAL);
    expect(name(await failureOf(sent))).toBe('AbortError');
    expect(xhr.aborted).toBe(true);
  });

  test('annulé ailleurs : la requête s’arrête aussitôt', async () => {
    const stop = new AbortController();
    const { xhr, sent } = await sending(5_000, stop.signal);
    stop.abort();
    expect([name(await failureOf(sent)), xhr.aborted]).toEqual(['AbortError', true]);
  });
});
