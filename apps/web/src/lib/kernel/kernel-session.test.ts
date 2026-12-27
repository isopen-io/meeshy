import { afterEach, describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CODE, kernelBench, SECRET_NAME, SECRET_TEXT, secretFile, settle, until, type KernelBench } from '@/test-support/kernel-bench';
import { depositBox, kernelDepositBench, settled } from '@/test-support/kernel-deposit-bench';

import { createKernelSession } from './kernel-session';
import type { KernelStateNews, KernelVault } from './kernel-vault';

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

describe('« Demander le code à chaque ajout » (#25160)', () => {
  /** Un coffre dont les clés de dépôt existent, le réglage actif ; et un navigateur dont le module tarde à venir. */
  const asking = async () => {
    const { gateway, browser, now, advance } = await kernelDepositBench();
    const maker = browser().open();
    await maker.create(CODE, 'alphanumeric');
    await settled(maker);
    expect(await maker.setCodeOnAdd(true)).toBeNull();
    await maker.leave();
    const page = browser(() => settle(400).then(depositBox));
    return session({ gateway, now, advance, vault: page.open(), another: page.open });
  };
  const isOpen = (vault: KernelVault): boolean => vault.store.getState().phase.kind === 'open';

  test('une garde finie referme le coffre aussitôt : rien en route ne le tient ouvert', async () => {
    const bench = await asking();
    const { vault, exit } = bench.kernel.keep();
    expect(await vault.unlock(CODE)).toEqual({ kind: 'opened' });
    exit();
    expect(isOpen(vault)).toBe(false);
    await until('la session révoquée', () => bench.gateway.sessions.size === 0);
  });

  test('le réglage appris par l’ajout sans code, l’événement manqué : la garde suivante a son propre code', async () => {
    const { gateway, browser, now, advance } = await kernelDepositBench();
    const page = browser();
    const bench = await session({ gateway, now, advance, vault: page.open(), another: page.open });
    const first = bench.kernel.keep();
    await first.vault.create(CODE, 'alphanumeric');
    await settled(first.vault);
    const elsewhere = browser().open();
    await elsewhere.unlock(CODE);
    await settled(elsewhere);
    expect(await elsewhere.setCodeOnAdd(true)).toBeNull();
    expect(await page.depositor.decide(['DOCUMENT'])).toEqual({ kind: 'code', reason: 'code-required' });
    const second = bench.kernel.keep();
    expect([isOpen(first.vault), isOpen(second.vault)]).toEqual([true, false]);
  });

  test('un ajout sans code, ou d’une garde à part, paraît dans l’écran ouvert', async () => {
    const { gateway, browser, now, advance } = await kernelDepositBench();
    const page = browser();
    const bench = await session({ gateway, now, advance, vault: page.open(), another: page.open });
    const { vault } = bench.kernel.enter();
    await vault.create(CODE, 'alphanumeric');
    await settled(vault);
    await vault.library.loadReadable();
    const shown = (): number => vault.store.getState().library.entries.DOCUMENT?.length ?? 0;
    const decision = await page.depositor.decide(['DOCUMENT']);
    if (decision.kind !== 'deposit') throw new Error(decision.reason);
    await page.depositor.deposit(secretFile(), decision.pin, new AbortController().signal);
    await bench.kernel.refreshOpen();
    expect(shown()).toBe(1);
    expect(await vault.setCodeOnAdd(true)).toBeNull();
    const own = bench.kernel.keep();
    await own.vault.unlock(CODE);
    own.adding.add([secretFile({ text: 'un autre contrat' })], 'u:lea');
    await until('rangé', () => own.adding.store.getState().length === 0);
    await own.refreshOpen();
    expect(shown()).toBe(2);
  });

  test('une garde pendant une autre demande son propre code, sans arrêter la première', async () => {
    const bench = await asking();
    const first = bench.kernel.keep();
    await first.vault.unlock(CODE);
    const second = bench.kernel.keep();
    expect([isOpen(first.vault), isOpen(second.vault)]).toEqual([true, false]);
    second.adding.add([secretFile()], 'u:lea');
    await settle(20);
    expect([bench.gateway.items.size, second.adding.store.getState().length]).toEqual([0, 1]);
    first.adding.add([secretFile({ name: 'premier.pdf', text: 'un autre contrat' })], 'u:lea');
    await until('le premier gardé', () => bench.gateway.items.size === 1 && first.adding.store.getState().length === 0);
    await second.vault.unlock(CODE);
    await until('le second gardé', () => bench.gateway.items.size === 2);
    first.exit();
    expect([isOpen(first.vault), isOpen(second.vault)]).toEqual([false, true]);
    second.exit();
    expect(isOpen(second.vault)).toBe(false);
    await until('les sessions révoquées', () => bench.gateway.sessions.size === 0);
  });

  test('une garde lancée d’un écran ouvert le demande aussi, et masquer l’onglet la referme', async () => {
    const bench = await asking();
    const screen = bench.kernel.enter();
    await screen.vault.unlock(CODE);
    const { vault } = bench.kernel.keep();
    expect([isOpen(screen.vault), isOpen(vault)]).toEqual([true, false]);
    await vault.unlock(CODE);
    bench.turn('hidden');
    expect([isOpen(screen.vault), isOpen(vault)]).toEqual([false, false]);
  });

  test('un autre compte retire le coffre de chaque garde et vide ce qu’elle attendait', async () => {
    const bench = await asking();
    const first = bench.kernel.keep();
    await first.vault.unlock(CODE);
    const second = bench.kernel.keep();
    const incoming = secretFile();
    second.adding.add([incoming], 'u:lea');
    bench.become('u:tom');
    expect([incoming.itemKey(), second.adding.store.getState()]).toEqual([null, []]);
    expect(await second.vault.unlock(CODE)).toEqual({ kind: 'failed', problem: 'locked' });
    expect(isOpen(first.vault)).toBe(false);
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
