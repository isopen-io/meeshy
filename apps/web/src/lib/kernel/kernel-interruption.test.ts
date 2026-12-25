import { describe, expect, test } from 'bun:test';

import { CODE, FOLDER_CODE, kernelBench, settle, until } from '@/test-support/kernel-bench';

import { opaqueEngine } from './opaque-engine';
import { createKernelService } from './kernel-service';
import { createKernelVault } from './kernel-vault';
import { answerOpaque, createKernelOpaque, type KernelOpaqueWorker } from './opaque-port';
import type { KernelOpaqueReply, KernelOpaqueRequest } from './kernel-opaque';

/** Un Worker qui prend son temps, et qui se tait une fois terminé, comme le vrai. */
function slowWorker() {
  const seen = { terminated: 0 };
  const open = (): KernelOpaqueWorker => {
    let isDead = false;
    const listeners: ((event: { readonly data: KernelOpaqueReply }) => void)[] = [];
    return {
      postMessage: (request: KernelOpaqueRequest) =>
        void setTimeout(async () => {
          const data = await answerOpaque(opaqueEngine, request);
          if (!isDead) listeners.forEach((listener) => listener({ data }));
        }, 40),
      addEventListener: (type: string, listener: (event: { readonly data: KernelOpaqueReply }) => void) => {
        if (type === 'message') listeners.push(listener);
      },
      terminate: () => {
        isDead = true;
        seen.terminated += 1;
      },
    };
  };
  return { seen, open };
}

async function locked() {
  const bench = await kernelBench();
  await bench.vault.create(CODE, 'alphanumeric');
  await bench.vault.setOwnCode(FOLDER_CODE, 'VIDEO');
  await bench.vault.leave();
  const { seen, open } = slowWorker();
  const vault = createKernelVault({ service: createKernelService({ transport: bench.gateway.transport }), opaque: createKernelOpaque(open), now: bench.now });
  await vault.refresh();
  const from = bench.gateway.paths().length;
  const sent = (): readonly string[] => bench.gateway.paths().slice(from).filter((path) => path.startsWith('POST'));
  const started = async (count = 1): Promise<void> => {
    while (sent().filter((path) => path === 'POST /unlock/start').length < count) await settle(2);
  };
  return { ...bench, vault, sent, started, worker: seen };
}

const EXITS = ['hidden', 'leave', 'retire'] as const;

describe('sortir pendant qu’un code se vérifie ne laisse jamais une ouverture interrompue', () => {
  for (const exit of EXITS) {
    test(`${exit}, code juste : l’ouverture se finit, sa session est révoquée, rien n’est adopté`, async () => {
      const { vault, gateway, sent, started, worker } = await locked();
      const opening = vault.unlock(CODE);
      await started();
      void vault[exit]();
      expect(await opening).toEqual({ kind: 'failed', problem: 'locked' });
      await until('la session révoquée', () => sent().at(-1) === 'POST /lock');
      expect(sent()).toEqual(['POST /unlock/start', 'POST /unlock/finish', 'POST /lock']);
      expect([gateway.pendingLogins(), gateway.sessions.size, gateway.failures()]).toEqual([0, 0, 0]);
      expect(vault.store.getState().readable).toEqual([]);
      expect(worker.terminated).toBe(1);
    });
  }

  test('code faux : il se déclare faux, une fois', async () => {
    const { vault, gateway, sent, started, worker } = await locked();
    const opening = vault.unlock('faux-code-3');
    await started();
    vault.hidden();
    await opening;
    expect(sent()).toEqual(['POST /unlock/start', 'POST /unlock/abort']);
    expect([gateway.pendingLogins(), gateway.failures()]).toEqual([0, 1]);
    expect(worker.terminated).toBe(1);
  });

  test('avant que le code ne parte, rien ne part', async () => {
    const { vault, sent, worker } = await locked();
    const opening = vault.unlock(CODE);
    vault.hidden();
    expect(await opening).toEqual({ kind: 'failed', problem: 'locked' });
    expect(sent()).toEqual([]);
    expect(worker.terminated).toBe(1);
  });

  test('le code d’un dossier aussi, sa session déjà révoquée', async () => {
    const { vault, gateway, started } = await locked();
    expect(await vault.unlock(CODE)).toEqual({ kind: 'opened' });
    const opening = vault.unlock(FOLDER_CODE, 'VIDEO');
    await started(2);
    vault.hidden();
    await opening;
    await until('conclu et révoqué', () => gateway.pendingLogins() === 0 && gateway.sessions.size === 0);
  });

  test('ce qui conclut part même si la page se ferme', async () => {
    const { vault, gateway } = await locked();
    await vault.unlock('faux-code-3');
    await vault.unlock(CODE);
    const requests = gateway.seen.filter(({ path }) => /\/unlock\/(finish|abort)$/.test(path));
    expect(requests.map(({ keepalive }) => keepalive)).toEqual([true, true]);
    expect(gateway.seen.filter(({ path }) => path.endsWith('/unlock/start')).map(({ keepalive }) => keepalive)).toEqual([undefined, undefined]);
  });
});

/** Un point Ristretto codé a toujours son premier bit à zéro : à un, il n'en est pas un. */
const nonCanonicalPoint = (response: string): string => {
  const bytes = Buffer.from(response, 'base64url');
  bytes[0] = (bytes[0] ?? 0) | 1;
  return bytes.toString('base64url');
};

describe('une réponse malformée n’est jamais comptée comme un mauvais code', () => {
  const mangled: readonly (readonly [string, (response: string) => string])[] = [
    ['vide', () => ''],
    ['tronquée', (response) => response.slice(0, 40)],
    ['hors alphabet', (response) => '*'.repeat(response.length)],
    ['nulle', (response) => 'A'.repeat(response.length)],
    ['un point hors du groupe', nonCanonicalPoint],
    ['rallongée', (response) => `${response}AAAA`],
    ['rallongée d’un octet', (response) => Buffer.concat([Buffer.from(response, 'base64url'), Buffer.from([0])]).toString('base64url')],
  ];
  for (const [name, mangle] of mangled) {
    test(name, async () => {
      const { vault, gateway, sent } = await locked();
      gateway.answer('/api/v1/me/kernel/unlock/start', () => {
        const request = gateway.seen.at(-1);
        if (request === undefined) throw new Error('attendu');
        const { data } = JSON.parse(new TextDecoder().decode(gateway.respond(request).body)) as { readonly data: { readonly loginResponse: string } };
        return gateway.ok({ ...data, loginResponse: mangle(data.loginResponse) });
      });
      expect((await vault.unlock(CODE)).kind).toBe('failed');
      expect(sent()).toEqual(['POST /unlock/start']);
      expect(gateway.failures()).toBe(0);
    });
  }
});
