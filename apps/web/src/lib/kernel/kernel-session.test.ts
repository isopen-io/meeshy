import { afterEach, describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CODE, kernelBench, SECRET_NAME, SECRET_TEXT, secretFile, settle, until, type KernelBench } from '@/test-support/kernel-bench';

import { createKernelSession } from './kernel-session';
import type { KernelStateNews } from './kernel-vault';

const listening = () => {
  const target = new EventTarget();
  return { addEventListener: target.addEventListener.bind(target), removeEventListener: target.removeEventListener.bind(target), fire: (type: string) => void target.dispatchEvent(new Event(type)) };
};

type Bench = Awaited<ReturnType<typeof session>>;

async function session(bench?: KernelBench) {
  const { vault, another, gateway, ...rest } = bench ?? (await kernelBench());
  let who: string | null = 'u:lea';
  let visibilityState: DocumentVisibilityState = 'visible';
  let created = 0;
  const identityListeners: (() => void)[] = [];
  const stateListeners = new Set<(news: KernelStateNews | null) => void>();
  const [doc, win] = [listening(), listening()];
  const kernel = createKernelSession({
    createVault: () => (created++ === 0 ? vault : another()),
    identity: () => who,
    watchIdentity: (listener) => {
      identityListeners.push(listener);
      return () => undefined;
    },
    watchState: (listener) => {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },
    document: { ...doc, get visibilityState() { return visibilityState; } },
    window: win,
  });
  return {
    ...rest,
    kernel,
    gateway,
    stateListeners,
    become: (next: string | null) => {
      who = next;
      identityListeners.forEach((listener) => listener());
    },
    turn: (next: DocumentVisibilityState) => {
      visibilityState = next;
      doc.fire('visibilitychange');
    },
    closePage: () => win.fire('pagehide'),
  };
}

describe('la vie du coffre dans l’onglet', () => {
  const exits: readonly (readonly [string, (bench: Bench, exit: () => void) => void])[] = [
    ['quitter l’écran', (_, exit) => exit()],
    ['masquer l’onglet', (bench) => bench.turn('hidden')],
    ['fermer la page', (bench) => bench.closePage()],
    ['se déconnecter', (bench) => bench.become(null)],
    ['changer de compte', (bench) => bench.become('u:tom')],
  ];
  for (const [name, act] of exits) {
    test(`${name} efface les clés aussitôt et révoque la session`, async () => {
      const bench = await session();
      const { vault, exit } = bench.kernel.enter();
      await vault.create(CODE, 'alphanumeric');
      await vault.library.add(secretFile());
      expect(bench.gateway.sessions.size).toBe(1);
      act(bench, exit);
      expect(vault.store.getState().readable).toEqual([]);
      expect(vault.store.getState().library.entries).toEqual({});
      await until('la session révoquée', () => bench.gateway.sessions.size === 0);
    });
  }

  test('un autre compte ne retrouve jamais le coffre du premier, ni ses fichiers en attente', async () => {
    const bench = await session();
    const first = bench.kernel.enter();
    bench.kernel.adding.add([secretFile()], 'u:lea');
    bench.become('u:tom');
    expect(bench.kernel.adding.store.getState()).toEqual([]);
    expect(bench.kernel.enter().vault).not.toBe(first.vault);
  });

  test('sortir détache l’écoute', async () => {
    const bench = await session();
    const { exit } = bench.kernel.enter();
    expect(bench.stateListeners.size).toBe(1);
    exit();
    expect(bench.stateListeners.size).toBe(0);
  });
});

describe('garder ces octets', () => {
  test('les fichiers choisis avant l’ouverture se rangent dès que le coffre s’ouvre', async () => {
    const bench = await session();
    const { vault } = bench.kernel.enter();
    await vault.create(CODE, 'alphanumeric');
    bench.turn('hidden');
    bench.kernel.adding.add([secretFile()], 'u:lea');
    expect(bench.kernel.adding.store.getState()[0]?.state).toEqual({ kind: 'waiting' });
    bench.turn('visible');
    await vault.unlock(CODE);
    await until('la file vidée', () => bench.kernel.adding.store.getState().length === 0);
    expect(bench.gateway.items.size).toBe(1);
  });

  test('un échec reste, se dit, et se reprend', async () => {
    const bench = await session();
    const { vault } = bench.kernel.enter();
    await vault.create(CODE, 'alphanumeric');
    bench.gateway.answer('/api/v1/me/kernel/items', () => bench.gateway.refuse(409, 'KERNEL_QUOTA_EXCEEDED'));
    const incoming = secretFile();
    bench.kernel.adding.add([incoming], 'u:lea');
    await until('l’échec dit', () => bench.kernel.adding.store.getState()[0]?.state.kind === 'failed');
    expect(bench.kernel.adding.store.getState()[0]?.state).toEqual({ kind: 'failed', problem: 'full' });
    bench.gateway.restore();
    bench.kernel.adding.retry(incoming.clientItemId);
    await until('la file vidée', () => bench.kernel.adding.store.getState().length === 0);
    expect(bench.gateway.items.size).toBe(1);
  });
});

describe('aucun stockage durable (#24420)', () => {
  const names = ['localStorage', 'sessionStorage', 'indexedDB', 'caches'] as const;
  const originals = names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  const journal = { ...console };
  afterEach(() => {
    Object.assign(console, journal);
    originals.forEach(([name, descriptor]) => (descriptor === undefined ? Reflect.deleteProperty(globalThis, name) : Object.defineProperty(globalThis, name, descriptor)));
  });

  test('créer, ranger, lire, se tromper, sortir : aucun stockage n’est même touché, aucun journal écrit', async () => {
    const touched: string[] = [];
    const recorder = (name: string): object => new Proxy({}, { get: (_, member) => (touched.push(`${name}.${String(member)}`), () => undefined), set: (_, member) => (touched.push(`${name}.${String(member)}`), true) });
    names.forEach((name) => Object.defineProperty(globalThis, name, { value: recorder(name), configurable: true, writable: true }));
    (['log', 'info', 'warn', 'error', 'debug'] as const).forEach((method) => Object.assign(console, { [method]: () => void touched.push(`console.${method}`) }));

    const bench = await session();
    const { vault, exit } = bench.kernel.enter();
    await vault.create(CODE, 'alphanumeric');
    await vault.library.add(secretFile());
    const entry = vault.store.getState().library.entries.DOCUMENT?.[0];
    if (entry === undefined) throw new Error('attendu');
    const content = await vault.library.content(entry);
    expect('blob' in content ? await content.blob.text() : null).toBe(SECRET_TEXT);
    expect(entry.manifest.name).toBe(SECRET_NAME);
    await vault.unlock('faux-code-3');
    exit();
    await settle();
    expect(touched).toEqual([]);
  });
});

test('aucun module du coffre ne nomme un stockage durable ni le cache de requêtes', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const under = (folder: string) => readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' }).map((name) => join(root, folder, name));
  const files = [...under('lib/kernel'), ...under('components/kernel'), join(root, 'routes/kernel.tsx')].filter((path) => /\.tsx?$/.test(path) && !path.includes('.test.'));
  expect(files.length).toBeGreaterThan(25);
  for (const path of files) {
    const source = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect([path, /localStorage|sessionStorage|indexedDB|caches\.|react-query|console\.|clipboard|showSaveFilePicker/.exec(source)?.[0]]).toEqual([path, undefined]);
  }
});
