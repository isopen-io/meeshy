import { describe, expect, test } from 'bun:test';

import type { FakeKernelGateway } from '@/test-support/fake-kernel-gateway';
import { CODE, FOLDER_CODE, kernelBench, settle } from '@/test-support/kernel-bench';
import { paged, reader } from '@/test-support/kernel-pages';

import { kernelIncoming, type KernelIncoming } from './kernel-incoming';
import type { KernelEntry } from './kernel-library';
import { KernelRefused } from './kernel-refusal';
import type { KernelResponse } from './kernel-transport';
import type { KernelVault } from './kernel-vault';

const ITEMS = '/api/v1/me/kernel/items';
const ALREADY = { kept: true, already: true } as const;

const media = (text: string, { mimeType = 'image/jpeg' }: { readonly mimeType?: string } = {}): KernelIncoming => kernelIncoming({ source: new Blob([text]), name: text, mimeType });
const namesIn = (vault: KernelVault) => (vault.store.getState().library.entries.IMAGE ?? []).map(({ manifest }) => manifest.name);

async function opened() {
  const bench = await kernelBench();
  await bench.vault.refresh();
  expect(await bench.vault.create(CODE, 'alphanumeric')).toBe('created');
  return bench;
}

/** La réponse de la vraie route à la demande en cours. */
const honest = (gateway: FakeKernelGateway): KernelResponse => {
  const request = gateway.seen.at(-1);
  if (request === undefined) throw new Error('attendu');
  return gateway.respond(request);
};
/** Dès que la prochaine ligne est créée, `then` reçoit son adresse. */
const onceCreated = (gateway: FakeKernelGateway, then: (path: string) => void): void =>
  gateway.answer(ITEMS, () => {
    const reply = honest(gateway);
    if (gateway.seen.at(-1)?.method === 'POST') then(`${ITEMS}/${String([...gateway.items.keys()].at(-1))}`);
    return reply;
  });
const down = (gateway: FakeKernelGateway) => (): KernelResponse => gateway.refuse(500, 'INTERNAL_ERROR');
const sentSince = (gateway: FakeKernelGateway) => {
  const from = gateway.paths().length;
  return () => gateway.paths().slice(from).map((path) => path.split('?')[0] ?? '');
};

describe('un lot lit son dossier une seule fois (#26631)', () => {
  const listings = (paths: readonly string[]) => paths.filter((path) => path === 'GET /items').length;

  /** Un coffre de cinq éléments, servi deux par deux : trois pages à chaque lecture. */
  async function inPages() {
    const bench = await opened();
    for (const text of ['un', 'deux', 'trois', 'quatre', 'cinq']) await bench.vault.library.add(media(text));
    const vault = await reader(paged(bench.gateway, 2));
    return { ...bench, vault, since: sentSince(bench.gateway) };
  }
  const addAll = async (vault: KernelVault, texts: readonly string[], lot: symbol) => {
    const outcomes = [];
    for (const text of texts) outcomes.push(await vault.library.add(media(text), undefined, undefined, lot));
    return outcomes;
  };

  test('ce qui y était déjà et les jumeaux du lot se reconnaissent, sans relire', async () => {
    const { vault, gateway, since } = await inPages();
    expect(await addAll(vault, ['six', 'deux', 'sept', 'six', 'cinq'], Symbol('lot'))).toEqual([{ kept: true }, ALREADY, { kept: true }, ALREADY, ALREADY]);
    expect(listings(since())).toBe(3);
    expect(gateway.items.size).toBe(7);
    expect(namesIn(vault)).toHaveLength(7);
  });

  test('un compte servi périmé au départ ne coûte pas une seconde lecture', async () => {
    const { vault, another, gateway } = await inPages();
    const second = another();
    await second.unlock(CODE);
    await second.library.add(media('d’ailleurs'));
    const since = sentSince(gateway);
    expect(await addAll(vault, ['six', 'sept', 'd’ailleurs'], Symbol('lot'))).toEqual([{ kept: true }, { kept: true }, ALREADY]);
    expect(listings(since())).toBe(3);
  });

  test('un autre lot relit le dossier', async () => {
    const { vault, since } = await inPages();
    await addAll(vault, ['six'], Symbol('lot'));
    await addAll(vault, ['sept'], Symbol('lot'));
    expect(listings(since())).toBe(6);
  });

  test('un autre appareil y a rangé quelque chose entre-temps : le dossier se relit, et le trouve', async () => {
    const { vault, another, gateway } = await inPages();
    const lot = Symbol('lot');
    const second = another();
    await second.unlock(CODE);
    await addAll(vault, ['six'], lot);
    await second.library.add(media('d’ailleurs'));
    // Le compte servi après cet ajout ne dit plus ce que ce lot a lu.
    await addAll(vault, ['sept'], lot);
    expect(await addAll(vault, ['d’ailleurs'], lot)).toEqual([ALREADY]);
    expect(gateway.items.size).toBe(8);
  });

  test('un élément retiré ailleurs, un autre rangé à sa place : « déjà » ne se dit pas de mémoire', async () => {
    const { vault, another, gateway } = await inPages();
    const lot = Symbol('lot');
    const second = another();
    await second.unlock(CODE);
    await addAll(vault, ['six'], lot);
    await second.library.loadEntries('IMAGE');
    const gone = [...gateway.items.keys()][0];
    expect(await second.library.remove(second.store.getState().library.entries.IMAGE!.find(({ id }) => id === gone)!)).toBeNull();
    await second.library.add(media('sa place'));
    expect(await addAll(vault, ['un'], lot)).toEqual([{ kept: true }]);
  });

  test('retiré d’ici pendant le lot, il se garde de nouveau', async () => {
    const { vault } = await inPages();
    const lot = Symbol('lot');
    await addAll(vault, ['six'], lot);
    const [six] = vault.store.getState().library.entries.IMAGE ?? [];
    expect(await vault.library.remove(six!)).toBeNull();
    expect(await addAll(vault, ['six'], lot)).toEqual([{ kept: true }]);
  });

  test('sorti puis rentré, le même lot relit : rien de déchiffré ne survit à la sortie', async () => {
    const { vault, since } = await inPages();
    const lot = Symbol('lot');
    await addAll(vault, ['six'], lot);
    await vault.leave();
    expect(await vault.unlock(CODE)).toEqual({ kind: 'opened' });
    expect(await addAll(vault, ['six', 'un'], lot)).toEqual([ALREADY, ALREADY]);
    expect(listings(since())).toBe(6);
  });

  test('un ajout qui échoue ne laisse pas de mémoire derrière lui : le suivant relit', async () => {
    const { vault, gateway, since } = await inPages();
    const lot = Symbol('lot');
    await addAll(vault, ['six'], lot);
    onceCreated(gateway, (path) => gateway.answer(`${path}/commit`, down(gateway)));
    expect(await addAll(vault, ['sept'], lot)).toEqual([{ kept: false, problem: 'generic' }]);
    gateway.restore();
    expect(await addAll(vault, ['huit'], lot)).toEqual([{ kept: true }]);
    expect(listings(since())).toBe(6);
  });

  test('validé sans que la réponse arrive, puis repris après un autre fichier du lot : il est gardé, il n’y était pas « déjà » (#26489)', async () => {
    const { vault, gateway } = await inPages();
    const lot = Symbol('lot');
    const incoming = media('six');
    onceCreated(gateway, (path) => gateway.answer(`${path}/commit`, () => (honest(gateway), Promise.reject(new KernelRefused({ kind: 'unreachable' })))));
    expect(await vault.library.add(incoming, undefined, undefined, lot)).toEqual({ kept: false, problem: 'offline' });
    gateway.restore();
    expect(await addAll(vault, ['sept'], lot)).toEqual([{ kept: true }]);
    const since = sentSince(gateway);
    expect(await vault.library.add(incoming, undefined, undefined, lot)).toEqual({ kept: true });
    expect([since().includes('POST /items'), gateway.items.size]).toEqual([true, 7]);
  });

  test('une ligne qui ne s’ouvre pas ne fait pas relire le dossier', async () => {
    const { vault, gateway } = await inPages();
    const [first] = gateway.items.values();
    gateway.items.set(first!.id, { ...first!, json: { ...first!.json, encryptedManifest: 'illisible' } });
    const since = sentSince(gateway);
    expect(await addAll(vault, ['six', 'deux', 'sept'], Symbol('lot'))).toEqual([{ kept: true }, ALREADY, { kept: true }]);
    expect(listings(since())).toBe(3);
  });

  test('photos et vidéos mêlées : une lecture par dossier', async () => {
    const { vault, gateway } = await opened();
    const lot = Symbol('lot');
    const since = sentSince(gateway);
    for (const [text, mimeType] of [['a', 'image/jpeg'], ['b', 'video/mp4'], ['c', 'image/jpeg'], ['d', 'video/mp4']] as const) {
      expect(await vault.library.add(media(text, { mimeType }), undefined, undefined, lot)).toEqual({ kept: true });
    }
    expect(listings(since())).toBe(2);
  });

  test('un compte servi périmé, et tout y est déjà : une seule lecture aussi', async () => {
    const { vault, another, gateway } = await inPages();
    const second = another();
    await second.unlock(CODE);
    await second.library.add(media('d’ailleurs'));
    const since = sentSince(gateway);
    expect(await addAll(vault, ['un', 'deux', 'trois', 'quatre'], Symbol('lot'))).toEqual([ALREADY, ALREADY, ALREADY, ALREADY]);
    expect(listings(since())).toBe(3);
  });

  test('un dossier au-delà de ce qu’on retient se relit', async () => {
    const { vault, gateway } = await opened();
    const lot = Symbol('lot');
    await vault.library.add(media('un'));
    const [row] = gateway.items.values();
    Array.from({ length: 2_000 }, (_, at) => gateway.items.set(`de-plus-${String(at)}`, { ...row!, id: `de-plus-${String(at)}` }));
    const phone = await reader(paged(gateway, 3_000));
    const since = sentSince(gateway);
    expect(await addAll(phone, ['deux', 'trois'], lot)).toEqual([{ kept: true }, { kept: true }]);
    expect(listings(since())).toBe(2);
  }, 60_000);

  test('une lecture d’écran plus lente n’efface pas ce que le lot vient de ranger', async () => {
    const { gateway } = await inPages();
    let isSlow = false;
    let arrive = (): void => undefined;
    const late = new Promise<void>((resolve) => (arrive = resolve));
    const vault = await reader(async (request) => {
      const reply = await paged(gateway, 3)(request);
      if (isSlow && request.path.includes('cursor=1')) await late;
      return reply;
    });
    const lot = Symbol('lot');
    await addAll(vault, ['six'], lot);
    isSlow = true;
    const screen = vault.library.loadEntries('IMAGE');
    await settle(20);
    await addAll(vault, ['sept'], lot);
    arrive();
    await screen;
    isSlow = false;
    await addAll(vault, ['huit'], lot);
    expect(namesIn(vault).toSorted()).toEqual(['cinq', 'deux', 'huit', 'quatre', 'sept', 'six', 'trois', 'un']);
    expect(gateway.items.size).toBe(8);
  });
});

describe('ce qu’un lot a lu ne survit ni à la sortie ni à la fermeture de son dossier (#26631)', () => {
  const collectGarbage = (): void => (globalThis as unknown as { readonly Bun: { readonly gc: (force: boolean) => void } }).Bun.gc(true);
  const listed = (vault: KernelVault): readonly WeakRef<KernelEntry>[] => (vault.store.getState().library.entries.IMAGE ?? []).map((entry) => new WeakRef(entry));
  const stillHeld = async (lines: readonly WeakRef<KernelEntry>[]): Promise<number> => {
    for (let turn = 0; turn < 40 && lines.some((line) => line.deref() !== undefined); turn += 1) {
      await settle(5);
      collectGarbage();
    }
    return lines.filter((line) => line.deref() !== undefined).length;
  };

  async function withLot() {
    const bench = await opened();
    for (let at = 0; at < 20; at += 1) await bench.vault.library.add(media(`photo ${String(at)}`));
    const lot = Symbol('lot');
    const keep = (text: string) => bench.vault.library.add(media(text), undefined, undefined, lot);
    return { ...bench, keep };
  }

  test('sorti du Kernel', async () => {
    const { vault, keep } = await withLot();
    await keep('une de plus');
    const lines = listed(vault);
    expect(lines).toHaveLength(21);
    await vault.leave();
    expect(await stillHeld(lines)).toBe(0);
  });

  test('sorti pendant qu’une part est en vol', async () => {
    const { vault, gateway, keep } = await withLot();
    await keep('une de plus');
    let fly = (): void => undefined;
    const inFlight = new Promise<void>((resolve) => (fly = resolve));
    onceCreated(gateway, (path) =>
      gateway.answer(`${path}/parts/0`, () => {
        fly();
        return new Promise<KernelResponse>(() => undefined);
      }),
    );
    void keep('en vol');
    await inFlight;
    const lines = listed(vault);
    await vault.leave();
    expect(await stillHeld(lines)).toBe(0);
  });

  test('un dossier à code propre refermé après sa minute : rouvert, il se relit', async () => {
    const { vault, gateway, keep, advance } = await withLot();
    expect(await vault.setOwnCode(FOLDER_CODE, 'IMAGE')).toBeNull();
    await keep('une de plus');
    const lines = listed(vault);
    vault.categoryLeft('IMAGE');
    advance(61_000);
    vault.tick();
    expect(vault.isReadable('IMAGE')).toBe(false);
    expect(await stillHeld(lines)).toBe(0);
    expect(await vault.unlock(FOLDER_CODE, 'IMAGE')).toEqual({ kind: 'opened' });
    const since = sentSince(gateway);
    expect(await keep('photo 3')).toEqual(ALREADY);
    expect(since().filter((path) => path === 'GET /items')).toHaveLength(1);
  });
});
