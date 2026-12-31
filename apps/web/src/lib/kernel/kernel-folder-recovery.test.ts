import { describe, expect, test } from 'bun:test';

import { CODE, FOLDER_CODE, kernelBench, secretFile, type KernelBench } from '@/test-support/kernel-bench';
import { keepMessage } from '@/test-support/kernel-kept-bench';

const WRONG = 'faux-code-3';
const NEXT = 'autre-code-88';
const COPY = 'POST /folders/recovery';

/** Un fichier dans DOCUMENT sous son propre code ; le Kernel ouvert, ce dossier fermé. */
async function closedFolder(options: Parameters<typeof kernelBench>[0] = {}): Promise<KernelBench> {
  const bench = await kernelBench(options);
  await bench.vault.create(CODE, 'alphanumeric');
  await bench.vault.library.add(secretFile());
  expect(await bench.vault.setOwnCode(FOLDER_CODE, 'DOCUMENT')).toBeNull();
  await bench.vault.lock();
  expect((await bench.vault.unlock(CODE)).kind).toBe('opened');
  bench.gateway.seen.length = 0;
  return bench;
}

const count = ({ gateway }: KernelBench, path: string): number => gateway.paths().filter((seen) => seen === path).length;
const names = ({ vault }: KernelBench): readonly (string | undefined)[] => (vault.store.getState().library.entries.DOCUMENT ?? []).map(({ manifest }) => manifest?.name);

describe('seul le code du Kernel se compte (#26902)', () => {
  test('douze codes de dossier faux : rien ne se compte, rien ne s’annonce, rien ne s’efface', async () => {
    const bench = await closedFolder();
    for (let turn = 0; turn < 12; turn += 1) expect(await bench.vault.unlock(WRONG, 'DOCUMENT')).toMatchObject({ kind: 'wrong', info: { failures: 0, nextFailureDestroys: false } });
    expect([bench.gateway.failures(), bench.gateway.state(), bench.vault.store.getState().phase.kind]).toEqual([0, 'ACTIVE', 'open']);
  });

  test('un Kernel à un essai de la fin : le code du dossier part sans avertissement, et ne touche pas ce compteur', async () => {
    const bench = await closedFolder();
    bench.gateway.setFailures(9);
    expect(await bench.vault.unlock(WRONG, 'DOCUMENT')).toMatchObject({ kind: 'wrong' });
    expect(bench.vault.store.getState().status?.nextFailureDestroys).toBe(true);
    expect((await bench.vault.unlock(FOLDER_CODE, 'DOCUMENT')).kind).toBe('opened');
    expect([bench.gateway.failures(), bench.gateway.state()]).toEqual([9, 'ACTIVE']);
  });

  test('l’état manque après un code de dossier faux : le compteur du Kernel à l’écran reste le sien', async () => {
    const bench = await closedFolder();
    bench.gateway.setFailures(9);
    await bench.vault.refresh();
    let reads = 0;
    bench.gateway.answer('/api/v1/me/kernel', () => {
      const request = bench.gateway.seen.at(-1);
      return reads++ === 0 && request !== undefined ? bench.gateway.respond(request) : bench.gateway.refuse(502, 'BAD_GATEWAY');
    });
    await bench.vault.unlock(WRONG, 'DOCUMENT');
    expect(bench.vault.store.getState().status).toMatchObject({ consecutiveFailures: 9, nextFailureDestroys: true });
  });

  test('une passerelle plus ancienne compte encore : l’avertissement d’avant l’effacement reste', async () => {
    const bench = await closedFolder({ recovers: false });
    bench.gateway.setFailures(9);
    expect(await bench.vault.unlock(WRONG, 'DOCUMENT')).toEqual({ kind: 'last-try' });
    expect(bench.gateway.state()).toBe('ACTIVE');
  });
});

describe('le code d’un dossier oublié se remplace avec celui du Kernel (#26902)', () => {
  test('le code du Kernel, puis un nouveau code : ce qu’il gardait se lit encore, et l’ancien code n’ouvre plus', async () => {
    const bench = await closedFolder();
    const { vault, gateway } = bench;
    expect(vault.recoverable('DOCUMENT')).toBe(true);
    expect((await vault.recoverFolder(CODE, 'DOCUMENT')).kind).toBe('opened');
    expect([vault.isReadable('DOCUMENT'), vault.store.getState().readable.includes('DOCUMENT')]).toEqual([false, false]);
    expect(await vault.setOwnCode(NEXT, 'DOCUMENT')).toBeNull();
    expect(vault.isReadable('DOCUMENT')).toBe(true);
    await vault.library.loadEntries('DOCUMENT');
    expect(names(bench)).toEqual(['passeport-de-lea.pdf']);
    await vault.lock();
    await vault.unlock(CODE);
    expect((await vault.unlock(FOLDER_CODE, 'DOCUMENT')).kind).toBe('wrong');
    expect((await vault.unlock(NEXT, 'DOCUMENT')).kind).toBe('opened');
    expect(gateway.recoveryKey('DOCUMENT')?.length).toBe(80);
  });

  test('sans code : le dossier s’ouvre avec celui du Kernel, et sa copie n’existe plus', async () => {
    const bench = await closedFolder();
    await bench.vault.recoverFolder(CODE, 'DOCUMENT');
    expect(await bench.vault.removeOwnCode('DOCUMENT')).toBeNull();
    expect([bench.vault.mode('DOCUMENT'), bench.vault.isReadable('DOCUMENT'), bench.gateway.recoveryKey('DOCUMENT')]).toEqual(['INHERITED', true, undefined]);
    await bench.vault.lock();
    await bench.vault.unlock(CODE);
    await bench.vault.library.loadEntries('DOCUMENT');
    expect(names(bench)).toEqual(['passeport-de-lea.pdf']);
  });

  test('un genre gardé à part se reprend pareil', async () => {
    const bench = await kernelBench({ separates: true });
    await bench.vault.create(CODE, 'alphanumeric');
    await keepMessage(bench);
    await bench.vault.setOwnCode(FOLDER_CODE, 'KEPT_MESSAGE');
    await bench.vault.lock();
    await bench.vault.unlock(CODE);
    expect((await bench.vault.recoverFolder(CODE, 'KEPT_MESSAGE')).kind).toBe('opened');
    expect(bench.vault.isReadable('KEPT_MESSAGE')).toBe(false);
    expect(await bench.vault.removeOwnCode('KEPT_MESSAGE')).toBeNull();
    expect([bench.vault.mode('KEPT_MESSAGE'), bench.gateway.places()]).toEqual(['INHERITED', ['KEPT']]);
  });

  test('ce code-là est un VRAI essai : faux, il se compte, et le dernier demande l’accord', async () => {
    const bench = await closedFolder();
    expect(await bench.vault.recoverFolder(WRONG, 'DOCUMENT')).toMatchObject({ kind: 'wrong', info: { failures: 1 } });
    bench.gateway.setFailures(9);
    expect(await bench.vault.recoverFolder(WRONG, 'DOCUMENT')).toEqual({ kind: 'last-try' });
    expect(await bench.vault.recoverFolder(WRONG, 'DOCUMENT', { lastTryAccepted: true })).toEqual({ kind: 'destroyed' });
  });

  test('renoncer efface la clé rendue : le dossier garde son code', async () => {
    const bench = await closedFolder();
    await bench.vault.recoverFolder(CODE, 'DOCUMENT');
    bench.vault.endRecovery();
    expect([bench.vault.isReadable('DOCUMENT'), await bench.vault.setOwnCode(NEXT, 'DOCUMENT')]).toEqual([false, 'category-closed']);
    expect((await bench.vault.unlock(FOLDER_CODE, 'DOCUMENT')).kind).toBe('opened');
  });

  test('un dossier sans copie le dit ; ouvert une fois avec son code, il la reçoit', async () => {
    const bench = await closedFolder();
    const { vault, gateway } = bench;
    gateway.forgetRecovery('DOCUMENT');
    await vault.refresh();
    expect(vault.recoverable('DOCUMENT')).toBe(false);
    expect(await vault.recoverFolder(CODE, 'DOCUMENT')).toEqual({ kind: 'failed', problem: 'not-recoverable' });
    expect(vault.isReadable('DOCUMENT')).toBe(false);
    expect((await vault.unlock(FOLDER_CODE, 'DOCUMENT')).kind).toBe('opened');
    expect([count(bench, COPY), vault.recoverable('DOCUMENT')]).toEqual([1, true]);
    await vault.lock();
    await vault.unlock(CODE);
    await vault.unlock(FOLDER_CODE, 'DOCUMENT');
    expect(count(bench, COPY)).toBe(1);
    await vault.lock();
    await vault.unlock(CODE);
    expect((await vault.recoverFolder(CODE, 'DOCUMENT')).kind).toBe('opened');
  });

  test('une copie qui ne s’ouvre pas ne pose rien : le dossier garde son code', async () => {
    const bench = await closedFolder();
    bench.gateway.forgetRecovery('DOCUMENT', 'A'.repeat(80));
    expect(await bench.vault.recoverFolder(CODE, 'DOCUMENT')).toEqual({ kind: 'failed', problem: 'not-recoverable' });
    expect((await bench.vault.unlock(FOLDER_CODE, 'DOCUMENT')).kind).toBe('opened');
  });

  test('changer le code du Kernel garde la copie bonne', async () => {
    const bench = await closedFolder();
    expect(await bench.vault.changeVaultCode(NEXT, 'alphanumeric')).toBeNull();
    expect((await bench.vault.recoverFolder(NEXT, 'DOCUMENT')).kind).toBe('opened');
  });

  test('une passerelle plus ancienne : rien n’est offert, rien ne lui est demandé, poser un code marche', async () => {
    const bench = await closedFolder({ recovers: false });
    expect(bench.vault.recoverable('DOCUMENT')).toBeNull();
    expect((await bench.vault.unlock(FOLDER_CODE, 'DOCUMENT')).kind).toBe('opened');
    expect(await bench.vault.setOwnCode(NEXT, 'DOCUMENT')).toBeNull();
    expect(count(bench, COPY)).toBe(0);
  });

  test('ni code ni clé ne partent : la passerelle ne voit que des clés scellées', async () => {
    const bench = await closedFolder();
    await bench.vault.recoverFolder(CODE, 'DOCUMENT');
    await bench.vault.setOwnCode(NEXT, 'DOCUMENT');
    const sent = JSON.stringify(bench.gateway.seen.map(({ json }) => json));
    for (const secret of [CODE, FOLDER_CODE, NEXT]) expect(sent).not.toContain(secret);
  });
});
