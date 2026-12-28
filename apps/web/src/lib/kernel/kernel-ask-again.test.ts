import { describe, expect, test } from 'bun:test';

import { CODE, FOLDER_CODE, kernelBench, until } from '@/test-support/kernel-bench';

import { refusalOf } from './kernel-refusal';
import type { KernelResponse } from './kernel-transport';

const FINISH = '/api/v1/me/kernel/unlock/finish';
const ABORT = '/api/v1/me/kernel/unlock/abort';

const refused = (status: number, body: Readonly<Record<string, unknown>>, retryAfter?: string): KernelResponse => ({
  status,
  body: new TextEncoder().encode(JSON.stringify(body)),
  ...(retryAfter === undefined ? {} : { retryAfter }),
});
const LATER = refused(503, { success: false, code: 'KERNEL_UNAVAILABLE', retryAfter: 2 });
const NO_ATTEMPT = refused(409, { success: false, code: 'KERNEL_NO_ATTEMPT' });

/** Un Kernel fermé, avec un dossier à son propre code, et les attentes que la vérification a prises. */
async function locked(during: () => void = () => undefined) {
  const waits: number[] = [];
  const bench = await kernelBench({ wait: async (ms) => (waits.push(ms), during()) });
  await bench.vault.create(CODE, 'alphanumeric');
  await bench.vault.setOwnCode(FOLDER_CODE, 'VIDEO');
  await bench.vault.leave();
  await bench.vault.refresh();
  const from = bench.gateway.seen.length;
  const sent = (path: string) => bench.gateway.seen.slice(from).filter((request) => request.path === path);
  /** Les réponses de cette route, dans l'ordre ; ensuite, la vraie. */
  const answers = (path: string, ...replies: readonly KernelResponse[]): void => {
    const queue = [...replies];
    bench.gateway.answer(path, () => {
      const request = bench.gateway.seen.at(-1);
      if (request === undefined) throw new Error('attendu');
      return queue.shift() ?? bench.gateway.respond(request);
    });
  };
  const starts = (): number => sent('/api/v1/me/kernel/unlock/start').length;
  return { ...bench, waits, sent, answers, starts };
}

describe('la base manque un instant pendant qu’un code se vérifie (#26665)', () => {
  test('la même demande se refait après le délai dit, et le Kernel s’ouvre', async () => {
    const { vault, gateway, waits, sent, answers, starts } = await locked();
    answers(FINISH, LATER, LATER);
    expect(await vault.unlock(CODE)).toEqual({ kind: 'opened' });
    expect(waits).toEqual([2_000, 2_000]);
    expect(new Set(sent(FINISH).map(({ json }) => JSON.stringify(json))).size).toBe(1);
    expect([sent(FINISH).length, starts(), gateway.failures()]).toEqual([3, 1, 0]);
  });

  test('le code propre d’un dossier aussi, sous la même session', async () => {
    const { vault, waits, sent, answers } = await locked();
    await vault.unlock(CODE);
    answers(FINISH, LATER);
    expect(await vault.unlock(FOLDER_CODE, 'VIDEO')).toEqual({ kind: 'opened' });
    expect(waits).toEqual([2_000]);
    const [first, second] = sent(FINISH).slice(-2);
    expect(second).toEqual(first!);
  });

  test('un code faux se déclare de nouveau, et ne se compte qu’une fois', async () => {
    const { vault, gateway, waits, sent, answers } = await locked();
    answers(ABORT, LATER);
    expect(await vault.unlock('faux-code-3')).toMatchObject({ kind: 'wrong', info: { failures: 1 } });
    expect(waits).toEqual([2_000]);
    expect(sent(ABORT).map(({ json }) => json)).toEqual([sent(ABORT)[0]?.json, sent(ABORT)[0]?.json]);
    expect(gateway.failures()).toBe(1);
  });

  for (const [what, code, path] of [['juste', CODE, FINISH], ['faux', 'faux-code-3', ABORT]] as const) {
    test(`la panne dure, code ${what} : trois nouvelles demandes, puis « le serveur ne répond pas », jamais « code faux »`, async () => {
      const { vault, gateway, waits, sent, answers } = await locked();
      answers(path, ...Array.from({ length: 9 }, () => LATER));
      expect(await vault.unlock(code)).toEqual({ kind: 'failed', problem: 'no-answer' });
      expect([waits.length, sent(path).length, gateway.failures()]).toEqual([3, 4, 0]);
      expect(vault.store.getState().phase.kind).toBe('locked');
    });
  }

  test('un délai trop long pour rester devant la porte : rien ne se refait', async () => {
    const { vault, waits, sent, answers } = await locked();
    answers(FINISH, refused(503, { code: 'KERNEL_UNAVAILABLE', retryAfter: 60 }));
    expect(await vault.unlock(CODE)).toEqual({ kind: 'failed', problem: 'no-answer' });
    expect([waits.length, sent(FINISH).length]).toEqual([0, 1]);
  });

  test('la place a été rendue pendant la panne : l’ouverture entière se refait, une fois', async () => {
    const { vault, gateway, starts, answers } = await locked();
    answers(FINISH, LATER, NO_ATTEMPT);
    expect(await vault.unlock(CODE)).toEqual({ kind: 'opened' });
    expect([starts(), gateway.failures()]).toEqual([2, 0]);
  });

  test('rendue pendant qu’un code faux se déclare : rien ne se rejoue tout seul, il pourrait se compter deux fois', async () => {
    const { vault, starts, answers } = await locked();
    answers(ABORT, LATER, NO_ATTEMPT);
    expect(await vault.unlock('faux-code-3')).toEqual({ kind: 'failed', problem: 'no-answer' });
    expect(starts()).toBe(1);
  });

  test('rendue encore : le serveur ne répond pas, et rien ne tourne sans fin', async () => {
    const { vault, starts, answers } = await locked();
    answers(FINISH, LATER, NO_ATTEMPT, LATER, NO_ATTEMPT);
    expect(await vault.unlock(CODE)).toEqual({ kind: 'failed', problem: 'no-answer' });
    expect(starts()).toBe(2);
  });

  test('sans panne, un essai disparu ne relance rien', async () => {
    const { vault, starts, answers } = await locked();
    answers(FINISH, NO_ATTEMPT);
    expect(await vault.unlock(CODE)).toEqual({ kind: 'failed', problem: 'generic' });
    expect(starts()).toBe(1);
  });

  test('sortir pendant l’attente : le code se conclut quand même, sa session est révoquée', async () => {
    const { vault, gateway, answers, starts } = await locked(() => vault.hidden());
    answers(FINISH, LATER);
    expect(await vault.unlock(CODE)).toEqual({ kind: 'failed', problem: 'locked' });
    await until('la session révoquée', () => gateway.sessions.size === 0);
    expect([gateway.pendingLogins(), starts()]).toEqual([0, 1]);
    expect(vault.store.getState().readable).toEqual([]);
  });
});

describe('ce qu’un 503 veut dire', () => {
  const kind = (body: unknown, retryAfter?: string) => refusalOf(503, body, { erasing: false, ...(retryAfter === undefined ? {} : { retryAfter }) });

  test('le délai se lit dans la réponse, sinon dans son en-tête', () => {
    expect(kind({ code: 'KERNEL_UNAVAILABLE', retryAfter: 2 }, '9')).toEqual({ kind: 'unavailable', retryAfterMs: 2_000 });
    expect(kind({ code: 'KERNEL_UNAVAILABLE' }, '5')).toEqual({ kind: 'unavailable', retryAfterMs: 5_000 });
  });

  test('sans délai, un Kernel que cette passerelle n’a pas ne se redemande pas', () => {
    expect(kind({ code: 'KERNEL_UNAVAILABLE' })).toEqual({ kind: 'unavailable' });
  });

  test('sans notre code, c’est le serveur qui manque : deux secondes', () => {
    for (const unreadable of [null, {}, 'Service Unavailable']) expect(kind(unreadable)).toEqual({ kind: 'unavailable', retryAfterMs: 2_000 });
    expect(kind({}, 'demain')).toEqual({ kind: 'unavailable', retryAfterMs: 2_000 });
  });
});
