import * as meEndpoints from '@meeshy/shared/api/endpoints/me';
import { describe, expect, test } from 'bun:test';

import { CODE, FOLDER_CODE, kernelBench, type KernelBench } from '@/test-support/kernel-bench';

import type { KernelTransport } from './kernel-transport';

const WRONG = 'faux-code-3';
const ACCEPTED = { lastTryAccepted: true } as const;

/** Un coffre refermé, son pavé à l'écran, l'état lu avant que les échecs ne se comptent ailleurs. */
async function locked(): Promise<KernelBench> {
  const bench = await kernelBench();
  await bench.vault.create(CODE, 'alphanumeric');
  await bench.vault.setOwnCode(FOLDER_CODE, 'DOCUMENT');
  await bench.vault.lock();
  bench.gateway.seen.length = 0;
  return bench;
}

const phase = ({ vault }: KernelBench) => vault.store.getState().phase;
const tries = ({ gateway }: KernelBench): number => gateway.paths().filter((path) => path === 'POST /unlock/start').length;
const lastRequest = ({ gateway }: KernelBench): Parameters<KernelTransport>[0] => {
  const request = gateway.seen.at(-1);
  if (request === undefined) throw new Error('attendu');
  return request;
};
/** Les `served` premières lectures de l'état passent, les suivantes échouent. */
const cutStatusAfter = (bench: KernelBench, served: number): void => {
  let reads = 0;
  bench.gateway.answer(meEndpoints.kernel, () => (reads++ < served ? bench.gateway.respond(lastRequest(bench)) : bench.gateway.refuse(502, 'BAD_GATEWAY')));
};

describe('aucun code ne part sur un état qu’on ne vient pas de lire (#24420)', () => {
  test('de retour sur l’onglet, la relecture échoue : le pavé ne se rend pas, et rien ne part', async () => {
    const bench = await locked();
    expect(phase(bench).kind).toBe('locked');
    bench.vault.hidden();
    bench.gateway.setFailures(9);
    cutStatusAfter(bench, 0);
    bench.vault.shown();
    expect(phase(bench).kind).toBe('loading');
    expect(await bench.vault.unlock(WRONG)).toEqual({ kind: 'failed', problem: 'generic' });
    expect([phase(bench).kind, tries(bench), bench.gateway.state()]).toEqual(['failed', 0, 'ACTIVE']);
  });

  test('de retour sur l’onglet, la relecture en cours : le code l’attend, et le dernier essai demande l’accord', async () => {
    const bench = await locked();
    bench.vault.hidden();
    bench.gateway.setFailures(9);
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    bench.gateway.answer(meEndpoints.kernel, async () => {
      const request = lastRequest(bench);
      await held;
      return bench.gateway.respond(request);
    });
    bench.vault.shown();
    const trying = bench.vault.unlock(WRONG);
    expect(phase(bench).kind).toBe('loading');
    release();
    expect(await trying).toEqual({ kind: 'last-try' });
    expect(phase(bench)).toMatchObject({ kind: 'locked', info: { nextFailureDestroys: true } });
    expect([tries(bench), bench.gateway.state()]).toEqual([0, 'ACTIVE']);
  });

  test('l’onglet resté visible, des échecs que rien n’a annoncés : l’accord d’abord, l’essai ensuite', async () => {
    const bench = await locked();
    bench.gateway.setFailures(9);
    expect(await bench.vault.unlock(WRONG)).toEqual({ kind: 'last-try' });
    expect([tries(bench), bench.gateway.state()]).toEqual([0, 'ACTIVE']);
    expect(await bench.vault.unlock(WRONG, null, ACCEPTED)).toEqual({ kind: 'destroyed' });
    expect([tries(bench), bench.gateway.state()]).toEqual([1, 'DESTROYED']);
  });

  test('le code d’un dossier part, lui : il ne détruit jamais rien (#26902)', async () => {
    const bench = await locked();
    await bench.vault.unlock(CODE);
    bench.gateway.setFailures(9);
    expect((await bench.vault.unlock(WRONG, 'DOCUMENT')).kind).toBe('wrong');
    expect([tries(bench), bench.gateway.state(), bench.gateway.failures(), phase(bench).kind]).toEqual([2, 'ACTIVE', 9, 'open']);
    expect(await bench.vault.unlock(FOLDER_CODE, 'DOCUMENT')).toEqual({ kind: 'opened' });
  });

  test('mis en pause ou détruit ailleurs : l’écran le dit, sans essai perdu', async () => {
    const paused = await locked();
    paused.gateway.setFailures(2);
    await paused.another().unlock(WRONG);
    expect((await paused.vault.unlock(WRONG)).kind).toBe('paused');
    expect([phase(paused).kind, paused.gateway.failures()]).toEqual(['paused', 3]);

    const destroyed = await locked();
    await destroyed.another().destroy('mot-de-passe');
    expect(await destroyed.vault.unlock(WRONG)).toEqual({ kind: 'destroyed' });
    expect([phase(destroyed).kind, tries(destroyed)]).toEqual(['destroyed', 0]);
  });
});

describe('la réponse de l’essai suffit à dire où en est le coffre (#24420)', () => {
  test('la relecture qui suit échoue : la pause se dit, et sa fin aussi', async () => {
    const bench = await locked();
    bench.gateway.setFailures(2);
    cutStatusAfter(bench, 1);
    expect((await bench.vault.unlock(WRONG)).kind).toBe('paused');
    expect(phase(bench)).toMatchObject({ kind: 'paused', until: bench.now() + 3_600_000, failures: 3, interrupted: false });
  });

  test('la relecture qui suit échoue : la destruction se dit', async () => {
    const bench = await locked();
    bench.gateway.setFailures(9);
    cutStatusAfter(bench, 1);
    expect(await bench.vault.unlock(WRONG, null, ACCEPTED)).toEqual({ kind: 'destroyed' });
    expect(phase(bench)).toMatchObject({ kind: 'destroyed', byFailures: true });
  });

  test('comme la passerelle le dit en service : 410, puis plus rien', async () => {
    const bench = await locked();
    cutStatusAfter(bench, 1);
    bench.gateway.answer(meEndpoints.kernelUnlockAbort, () => bench.gateway.refuse(410, 'KERNEL_VAULT_DESTROYED'));
    expect(await bench.vault.unlock(WRONG)).toEqual({ kind: 'destroyed' });
    expect(phase(bench).kind).toBe('destroyed');
  });

  test('un code faux : le compte servi par l’essai remplace l’ancien', async () => {
    const bench = await locked();
    cutStatusAfter(bench, 1);
    expect((await bench.vault.unlock(WRONG)).kind).toBe('wrong');
    expect(phase(bench)).toMatchObject({ kind: 'locked', info: { failures: 1, attemptsBeforeNextConsequence: 2 } });
  });
});
