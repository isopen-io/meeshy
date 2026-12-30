import { describe, expect, test } from 'bun:test';

import { CODE, kernelBench } from '@/test-support/kernel-bench';

import { randomKey, sealKey, sealText } from './kernel-crypto';
import { kernelLink } from './kernel-incoming';
import { linkOf, type KernelLinkTarget } from './kernel-kept';
import { KernelRefused } from './kernel-refusal';

const POST: KernelLinkTarget = { kind: 'post', id: '64f0c0ffee0000000000b001', type: 'REEL' };
const COMMUNITY: KernelLinkTarget = { kind: 'community', id: '64f0c0ffee0000000000c001' };
const TITLE = 'Le marché de Léa';

const opened = async (options: Parameters<typeof kernelBench>[0] = {}) => {
  const bench = await kernelBench(options);
  expect(await bench.vault.create(CODE, 'alphanumeric')).toBe('created');
  return bench;
};
const linksOf = (vault: Awaited<ReturnType<typeof kernelBench>>['vault']) => (vault.store.getState().library.entries.KEPT ?? []).map(({ kept }) => (kept === undefined ? null : linkOf(kept)));

describe('une publication, une story, un réel ou une communauté se garde par son lien (#26059)', () => {
  test('le premier lien crée le dossier, une seule fois ; il se relit, et rien n’en part en clair', async () => {
    const { vault, gateway } = await opened();
    expect(vault.isReadable('KEPT')).toBe(false);
    expect(await vault.library.add(kernelLink(POST, TITLE))).toEqual({ kept: true });
    expect(await vault.library.add(kernelLink(COMMUNITY, 'Les randonneurs'))).toEqual({ kept: true });
    expect(linksOf(vault)).toEqual([COMMUNITY, POST]);
    expect(gateway.paths().filter((path) => path === 'POST /folders')).toHaveLength(1);
    expect(vault.store.getState().status?.kept).toEqual({ ready: true, itemCount: 2 });
    const sent = JSON.stringify(gateway.seen.map(({ path, json }) => ({ path, json })));
    [TITLE, 'marché', POST.id, COMMUNITY.id, 'randonneurs'].forEach((secret) => expect(sent).not.toContain(secret));
  });

  test('une passerelle qui répond avant la fin de l’écran : deux appareils reçoivent la MÊME clé, la première en place', async () => {
    const { vault, another } = await opened();
    const second = another();
    expect((await second.unlock(CODE)).kind).toBe('opened');
    await vault.library.add(kernelLink(POST, TITLE));
    expect(second.isReadable('KEPT')).toBe(false);
    expect(await second.library.add(kernelLink(COMMUNITY, 'Les randonneurs'))).toEqual({ kept: true });
    expect(linksOf(second)).toEqual([COMMUNITY, POST]);
  });

  test('gardé deux fois, il n’y est qu’une : la seconde fois le dit', async () => {
    const { vault, gateway } = await opened();
    await vault.library.add(kernelLink(POST, TITLE));
    expect(await vault.library.add(kernelLink({ ...POST, type: 'POST' }, TITLE))).toEqual({ kept: true, already: true });
    expect(gateway.items.size).toBe(1);
  });

  test('gardé par un autre appareil depuis l’ouverture, il se reconnaît aussi', async () => {
    const { vault, another, gateway } = await opened();
    const second = another();
    await second.unlock(CODE);
    await vault.library.add(kernelLink(POST, TITLE));
    await second.refresh();
    expect(await second.library.add(kernelLink(POST, TITLE))).toEqual({ kept: true, already: true });
    expect(gateway.items.size).toBe(1);
  });

  test('une liste illisible n’empêche jamais de garder', async () => {
    const { vault, gateway } = await opened();
    await vault.library.add(kernelLink(POST, TITLE));
    const listing = { times: 0 };
    gateway.answer('/api/v1/me/kernel/items', () => {
      listing.times += 1;
      gateway.restore();
      return gateway.refuse(500, 'INTERNAL_ERROR');
    });
    expect(await vault.library.add(kernelLink(COMMUNITY, 'x'))).toEqual({ kept: true });
    expect([listing.times, gateway.items.size]).toEqual([1, 2]);
  });

  test('repris après une réponse perdue, un lien ne se trouve pas lui-même ; sa ligne absente, un jumeau vaut « déjà » (#26489)', async () => {
    const { vault, gateway } = await opened();
    const link = kernelLink(POST, TITLE);
    const items = '/api/v1/me/kernel/items';
    const lose = (isApplied: boolean) =>
      gateway.answer(items, () => {
        const created = gateway.respond(gateway.seen.at(-1)!);
        if (gateway.seen.at(-1)?.method !== 'POST') return created;
        gateway.answer(`${items}/${String([...gateway.items.keys()].at(-1))}/commit`, () => {
          if (isApplied) gateway.respond(gateway.seen.at(-1)!);
          return Promise.reject(new KernelRefused({ kind: 'unreachable' }));
        });
        return created;
      });
    lose(true);
    expect(await vault.library.add(link)).toEqual({ kept: false, problem: 'offline' });
    gateway.restore();
    expect(await vault.library.add(link)).toEqual({ kept: true });
    expect(gateway.items.size).toBe(1);

    const [entry] = vault.store.getState().library.entries.KEPT ?? [];
    expect(await vault.library.remove(entry!)).toBeNull();
    const unsent = kernelLink(POST, TITLE);
    lose(false);
    expect(await vault.library.add(unsent)).toEqual({ kept: false, problem: 'offline' });
    gateway.restore();
    expect(await vault.library.add(kernelLink(POST, TITLE))).toEqual({ kept: true });
    expect(await vault.library.add(unsent)).toEqual({ kept: true, already: true });
    expect([...gateway.items.values()].filter(({ state }) => state === 'COMMITTED')).toHaveLength(1);
  });

  test('retiré du Kernel, il n’y est plus', async () => {
    const { vault, gateway } = await opened();
    await vault.library.add(kernelLink(POST, TITLE));
    const [entry] = vault.store.getState().library.entries.KEPT ?? [];
    expect(await vault.library.remove(entry!)).toBeNull();
    expect([linksOf(vault), gateway.items.size]).toEqual([[], 0]);
  });
});

describe('le dossier des éléments gardés, à l’ouverture', () => {
  test('il se lit avec le code du Kernel, sur un autre appareil', async () => {
    const { vault, another } = await opened();
    await vault.library.add(kernelLink(POST, TITLE));
    const second = another();
    expect((await second.unlock(CODE)).kind).toBe('opened');
    expect(second.store.getState().readable).toContain('KEPT');
    await second.library.loadReadable();
    expect(linksOf(second)).toEqual([POST]);
  });

  test('une clé de dossier abîmée n’empêche pas le Kernel de s’ouvrir', async () => {
    const { vault, another, gateway } = await opened();
    await vault.library.add(kernelLink(POST, TITLE));
    gateway.setKeptKey(await sealKey(randomKey(), randomKey(), 'ck:KEPT:v1'));
    const second = another();
    expect((await second.unlock(CODE)).kind).toBe('opened');
    expect([second.isReadable('KEPT'), second.isReadable('IMAGE')]).toEqual([false, true]);
  });

  test('une passerelle plus ancienne ne dit rien de ce dossier : rien ne s’y garde, le reste ne bouge pas', async () => {
    const { vault, gateway } = await opened({ kept: false });
    expect(vault.store.getState().status?.kept).toBeNull();
    expect(await vault.library.add(kernelLink(POST, TITLE))).toEqual({ kept: false, problem: 'unavailable' });
    expect(gateway.items.size).toBe(0);
  });

  test('un élément d’une version plus récente ou mal formé se voit quand même, et se retire', async () => {
    const { vault, gateway } = await opened();
    await vault.library.add(kernelLink(POST, TITLE));
    const row = [...gateway.items.values()][0]!;
    gateway.items.set(row.id, { ...row, json: { ...row.json, partCount: 9 } });
    await vault.library.loadEntries('KEPT');
    const [entry] = vault.store.getState().library.entries.KEPT ?? [];
    expect(entry?.kept).toEqual({ state: 'unreadable' });
    expect(await vault.library.remove(entry!)).toBeNull();
  });

  test('un élément gardé dont le texte n’est pas de l’UTF-8 se voit aussi, et se retire (#26489)', async () => {
    const { vault, gateway } = await opened();
    const link = kernelLink(POST, TITLE);
    const dek = link.itemKey()!;
    await vault.library.add(link);
    const row = [...gateway.items.values()][0]!;
    gateway.items.set(row.id, { ...row, json: { ...row.json, encryptedManifest: await sealText(new Uint8Array([0x7b, 0xff, 0x7d]), dek, 'manifest:v1') } });
    await vault.library.loadEntries('KEPT');
    const [entry] = vault.store.getState().library.entries.KEPT ?? [];
    expect(entry?.kept).toEqual({ state: 'unreadable' });
    expect(await vault.library.remove(entry!)).toBeNull();
    expect(gateway.items.size).toBe(0);
  });
});
