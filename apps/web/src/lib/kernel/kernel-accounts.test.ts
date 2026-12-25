import { describe, expect, test } from 'bun:test';

import { CODE, kernelBench, secretFile, settle, type KernelBench } from '@/test-support/kernel-bench';

import { createKernelTransport, type KernelTransport } from './kernel-transport';
import { createKernelService } from './kernel-service';
import { createKernelSession } from './kernel-session';
import { createKernelVault } from './kernel-vault';
import { opaqueEngine } from './opaque-engine';

const listening = () => {
  const target = new EventTarget();
  return { addEventListener: target.addEventListener.bind(target), removeEventListener: target.removeEventListener.bind(target) };
};

/** Un onglet où plusieurs comptes se succèdent, chacun devant SA passerelle. */
async function tab(first: string | null, benches: Readonly<Record<string, KernelBench>>) {
  let who = first;
  let listener = (): void => undefined;
  const kernel = createKernelSession({
    createVault: () => {
      const bench = benches[who ?? ''];
      if (bench === undefined) throw new Error(`compte inattendu ${String(who)}`);
      return bench.another();
    },
    identity: () => who,
    watchIdentity: (heard) => {
      listener = heard;
      return () => undefined;
    },
    watchState: () => () => undefined,
    document: { ...listening(), visibilityState: 'visible' },
    window: listening(),
  });
  return { kernel, become: (next: string | null) => { who = next; listener(); }, becomeUnheard: (next: string) => { who = next; } };
}

describe('un fichier remis par un compte ne se range jamais chez un autre', () => {
  test('remis avant toute entrée, il part avec son compte, sa clé effacée', async () => {
    const b = await kernelBench();
    const page = await tab('u:a', { 'u:b': b });
    const incoming = secretFile();
    page.kernel.adding.add([incoming], 'u:a');
    page.become('u:b');
    expect(page.kernel.adding.store.getState()).toEqual([]);
    expect(incoming.itemKey()).toBeNull();
    const { vault } = page.kernel.enter();
    await vault.create(CODE, 'alphanumeric');
    await settle(30);
    expect(b.gateway.items.size).toBe(0);
  });

  test('trois comptes de suite, l’écran jamais démonté : le fichier de B n’arrive pas chez C', async () => {
    const benches = { 'u:a': await kernelBench(), 'u:b': await kernelBench(), 'u:c': await kernelBench() };
    const page = await tab('u:a', benches);
    const stale = page.kernel.enter();
    page.become('u:b');
    expect(await stale.vault.create(CODE, 'alphanumeric')).toBe('failed');
    page.kernel.adding.add([secretFile()], 'u:b');
    page.become('u:c');
    stale.exit();
    const { vault } = page.kernel.enter();
    await vault.create(CODE, 'alphanumeric');
    await settle(30);
    expect(Object.values(benches).map(({ gateway }) => gateway.items.size)).toEqual([0, 0, 0]);
  });

  test('un compte changé sans que personne ne l’ait dit ne range rien non plus', async () => {
    const b = await kernelBench();
    const page = await tab('u:a', { 'u:b': b });
    page.kernel.adding.add([secretFile()], 'u:a');
    page.becomeUnheard('u:b');
    const { vault } = page.kernel.enter();
    await vault.create(CODE, 'alphanumeric');
    await page.kernel.adding.run();
    expect(b.gateway.items.size).toBe(0);
  });

  test('lu pendant que le compte changeait, il est refusé à la remise ; sans compte, aussi', async () => {
    const page = await tab('u:a', {});
    const owner = page.kernel.account();
    page.become('u:b');
    const late = secretFile();
    page.kernel.adding.add([late], owner);
    page.kernel.adding.add([secretFile()], null);
    expect(page.kernel.adding.store.getState()).toEqual([]);
    expect(late.itemKey()).toBeNull();
  });
});

describe('le coffre d’un compte quitté', () => {
  test('ne se rouvre plus, même tenu par un écran encore monté', async () => {
    const page = await tab('u:a', { 'u:a': await kernelBench() });
    const { vault } = page.kernel.enter();
    await vault.create(CODE, 'alphanumeric');
    page.become('u:b');
    vault.shown();
    expect(await vault.unlock(CODE)).toEqual({ kind: 'failed', problem: 'locked' });
    expect(vault.store.getState().phase.kind).not.toBe('open');
  });

  test('son transport ne parle jamais au nom du suivant ; ce qui conclut garde le crédential de l’ouverture', async () => {
    let who = 'u:a';
    const spoken: string[] = [];
    const send: KernelTransport = createKernelTransport({
      base: '',
      owner: 'u:a',
      identity: () => who,
      credential: () => ({ kind: 'registered', token: who }),
      fetchImpl: (async (url: unknown, init?: RequestInit) => {
        spoken.push(`${String(url)} ${String(new Headers(init?.headers).get('authorization'))}`);
        return new Response('{}');
      }) as typeof fetch,
    });
    await send({ method: 'GET', path: '/ouvrir' });
    who = 'u:b';
    expect(await send({ method: 'GET', path: '/lire' }).then(() => 'parti', () => 'refusé')).toBe('refusé');
    expect(await send({ method: 'POST', path: '/unlock/start', json: {}, answersLate: true }).then(() => 'parti', () => 'refusé')).toBe('refusé');
    await send({ method: 'POST', path: '/lock', json: {}, keepalive: true, concludes: true });
    expect(spoken).toEqual(['/ouvrir Bearer u:a', '/lock Bearer u:a']);
  });

  test('un compte changé pendant le calcul du code laisse l’ouverture se conclure sous le sien', async () => {
    const bench = await kernelBench();
    const maker = bench.another();
    await maker.create(CODE, 'alphanumeric');
    await maker.leave();
    let who = 'u:a';
    const speakers = new Set<string>();
    const transport = createKernelTransport({
      base: '',
      owner: 'u:a',
      identity: () => who,
      credential: () => ({ kind: 'registered', token: who }),
      fetchImpl: (async (url: unknown, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        speakers.add(String(headers.get('authorization')));
        const { status, body } = bench.gateway.respond({ method: init?.method === 'POST' ? 'POST' : 'GET', path: String(url), session: headers.get('x-kernel-session'), ...(typeof init?.body === 'string' ? { json: JSON.parse(init.body) as Record<string, unknown> } : {}) });
        if (String(url).endsWith('/unlock/start')) {
          who = 'u:b';
          vault.retire();
        }
        return new Response(new Uint8Array(body), { status });
      }) as typeof fetch,
    });
    const vault = createKernelVault({ service: createKernelService({ transport, account: 'u:a' }), opaque: opaqueEngine });
    await vault.refresh();
    expect(await vault.unlock(CODE)).toEqual({ kind: 'failed', problem: 'locked' });
    expect(bench.gateway.pendingLogins()).toBe(0);
    expect(bench.gateway.sessions.size).toBe(0);
    expect([...speakers]).toEqual(['Bearer u:a']);
  });
});
