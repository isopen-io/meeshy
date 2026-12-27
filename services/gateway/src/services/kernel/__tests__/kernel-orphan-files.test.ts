/** Le balayage des fichiers du Kernel sans ligne (#26615) : son travail est borné, un refus du stockage ne le bloque pas, son journal ne nomme personne. */
const mockLines: unknown[][] = [];
const mockLog = Object.fromEntries(['info', 'warn', 'error'].map((level) => [level, (...line: unknown[]) => { mockLines.push([level, ...line]); }]));
jest.mock('../../../utils/logger-enhanced', () => ({ enhancedLogger: { child: () => mockLog, ...mockLog } }));

import { KernelSweepJob } from '../../../jobs/kernel-sweep';
import { KERNEL_ORPHAN_GRACE_MS, kernelOrphanEraseArmed, sweepOrphanKernelFiles, type KernelOrphanRound } from '../kernel-orphan-files';
import type { KernelShelf } from '../kernel-shelves';
import { KERNEL_DEPOSIT_SWEEP_GRACE_MS, KERNEL_PENDING_ITEM_TTL_MS } from '../kernel-sweep';
import { fakeKernelPrisma } from './kernel-fake-prisma';
import { VAULT, bucketWorld, hex, partKey } from './kernel-stored-world';

const NOW = new Date('2026-12-28T12:00:00Z');
const OLD = new Date(NOW.getTime() - KERNEL_ORPHAN_GRACE_MS - 1);

function harness() {
  const prisma = fakeKernelPrisma();
  const bucket = bucketWorld({ pageSize: 3 });
  const store = (n: number, parts = 1) => { for (let part = 0; part < parts; part += 1) bucket.put(partKey(hex(n), part), { at: OLD }); };
  const named = async (n: number, parts = 1) => {
    store(n, parts);
    await prisma.kernelItem.create({ data: { id: hex(n), vaultId: VAULT, clientItemId: `i${n}`, storageKey: `kernel/${VAULT}/${hex(n)}`, partCount: parts } });
  };
  const sweep = (options: Partial<Parameters<typeof sweepOrphanKernelFiles>[2]> = {}, shelf: KernelShelf = bucket.shelf) =>
    sweepOrphanKernelFiles(prisma as never, shelf, { now: NOW, apply: true, ...options });
  const left = () => [...bucket.objects.keys()].map((key) => Number.parseInt(key.split('/')[2]!, 16));
  return { prisma, bucket, store, named, sweep, left };
}

describe('le balayage des fichiers du Kernel sans ligne', () => {
  it('la grâce couvre tout ajout en cours', () => {
    expect(KERNEL_ORPHAN_GRACE_MS).toBeGreaterThan(2 * (KERNEL_PENDING_ITEM_TTL_MS + KERNEL_DEPOSIT_SWEEP_GRACE_MS));
  });

  it('n’efface que sur la valeur exacte « true »', () => {
    expect(kernelOrphanEraseArmed({ KERNEL_ORPHAN_ERASE_ENABLED: 'true' })).toBe(true);
    for (const value of [undefined, '', 'false', '1', 'TRUE', 'on']) expect(kernelOrphanEraseArmed({ KERNEL_ORPHAN_ERASE_ENABLED: value })).toBe(false);
  });

  it('ne lit pas la base quand rien n’est stocké', async () => {
    const h = harness();
    h.prisma.kernelItem.findMany = async () => { throw new Error('lecture inutile'); };
    expect(await h.sweep()).toMatchObject({ report: { named: 0, orphans: 0, stopped: null }, next: null });
  });

  it('un passage est borné, et le suivant reprend où il s’est arrêté', async () => {
    const h = harness();
    for (let n = 1; n <= 12; n += 1) await (n % 4 === 0 ? h.store(n, 2) : h.named(n, 2));
    const rounds: Array<KernelOrphanRound | null> = [];
    for (let round: KernelOrphanRound | undefined, passes = 0; passes < 10; passes += 1) {
      const already = h.bucket.asked.length;
      const { next, report } = await h.sweep({ round, passSize: 12 });
      // Quatre éléments de deux parts chacun, en pages de trois clés.
      expect(h.bucket.asked.length - already).toBeLessThanOrEqual(4);
      expect(report).toMatchObject({ named: 3, orphans: 1, erased: 2 });
      rounds.push(next);
      if (next === null) break;
      round = next;
    }
    expect(rounds).toEqual([{ after: `kernel/${VAULT}/${hex(4)}`, named: 3, orphans: 1 }, { after: `kernel/${VAULT}/${hex(8)}`, named: 6, orphans: 2 }, null]);
    expect(h.left().filter((n) => n % 4 === 0)).toEqual([]);
    expect(h.left()).toHaveLength(18);
  });

  it('la part des orphelins se juge sur le tour entier, pas sur sa dernière tranche', async () => {
    const h = harness();
    for (let n = 1; n <= 3; n += 1) await h.named(n);
    h.store(4);
    const { next } = await h.sweep({ passSize: 6 });
    expect(next).toMatchObject({ named: 3 });
    expect((await h.sweep({ round: next!, passSize: 6 })).report).toMatchObject({ named: 0, orphans: 1, erased: 1, stopped: null });
    expect((await harness().sweep()).report.stopped).toBeNull();
  });

  it('un fichier que le stockage refuse d’effacer ne retient pas les autres, et se retente', async () => {
    const h = harness();
    for (const n of [1, 2, 3]) await h.named(n);
    h.store(4, 2);
    h.store(5);
    const refusing: KernelShelf = { ...h.bucket.shelf, remove: async (key) => { if (key === partKey(hex(4))) throw new Error(`refus de ${key}`); await h.bucket.shelf.remove(key); } };
    expect((await h.sweep({}, refusing)).report).toMatchObject({ orphans: 2, erased: 2, failed: 1, stopped: null });
    expect([...h.bucket.objects.keys()].filter((key) => key.includes(hex(4)))).toEqual([partKey(hex(4))]);
    expect((await h.sweep()).report).toMatchObject({ orphans: 1, erased: 1, failed: 0 });
  });

  it('un stockage trop lent rend la main, le reste attend', async () => {
    const h = harness();
    for (const n of [1, 2, 3]) await h.named(n);
    h.store(4);
    h.store(5);
    let clock = NOW.getTime();
    const time = jest.spyOn(Date, 'now').mockImplementation(() => clock);
    try {
      const slow: KernelShelf = { ...h.bucket.shelf, remove: async (key) => { clock += 11 * 60_000; await h.bucket.shelf.remove(key); } };
      expect((await h.sweep({}, slow)).report).toMatchObject({ orphans: 2, erased: 1, stopped: 'time' });
      expect((await h.sweep()).report).toMatchObject({ orphans: 1, erased: 1, stopped: null });
    } finally {
      time.mockRestore();
    }
  });

  describe('dans la tâche horaire', () => {
    /** Le journal tel qu'il s'écrit : une erreur y met son message et sa pile. */
    const journal = () => JSON.stringify(mockLines, (_, value) => (value instanceof Error ? { message: value.message, stack: value.stack } : value));
    const job = (h: ReturnType<typeof harness>, shelves: readonly KernelShelf[] = [h.bucket.shelf]) => new KernelSweepJob(h.prisma as never, { now: () => NOW, store: h.bucket.store, shelves: () => shelves });
    const before = process.env.KERNEL_ORPHAN_ERASE_ENABLED;
    beforeEach(() => { mockLines.length = 0; });
    afterEach(() => { if (before === undefined) delete process.env.KERNEL_ORPHAN_ERASE_ENABLED; else process.env.KERNEL_ORPHAN_ERASE_ENABLED = before; });

    it('le compte va au journal même sans rien effacer, et aucun coffre, élément ni fichier n’y est nommé', async () => {
      const h = harness();
      for (const n of [1, 2, 3]) await h.named(n);
      h.store(4, 2);
      const refusing: KernelShelf = { ...h.bucket.shelf, remove: async (key) => { throw Object.assign(new Error(`refus de ${key}`), { code: 'EACCES' }); } };
      const unreadable: KernelShelf = { name: 'disk', remove: refusing.remove, itemsAfter: () => { throw Object.assign(new Error(`scandir ${partKey(hex(4))}`), { code: 'EIO' }); } };
      delete process.env.KERNEL_ORPHAN_ERASE_ENABLED;
      await job(h).runNow();
      expect(mockLines).toEqual([['info', expect.stringContaining('nothing erased'), expect.objectContaining({ shelf: 'bucket', applied: false, orphans: 1, files: 2, bytes: 14 })]]);
      process.env.KERNEL_ORPHAN_ERASE_ENABLED = 'true';
      await job(h, [unreadable, refusing]).runNow();
      expect(journal()).toContain('EIO');
      expect(journal()).toContain('EACCES');
      expect(journal()).not.toMatch(new RegExp(`kernel/|${VAULT}|${hex(4)}`));
      expect(h.left()).toEqual([1, 2, 3, 4, 4]);
    });

    it('un support en panne n’arrête ni l’autre ni la tâche', async () => {
      process.env.KERNEL_ORPHAN_ERASE_ENABLED = 'true';
      const h = harness();
      for (const n of [1, 2]) await h.named(n);
      h.store(3);
      const broken: KernelShelf = { name: 'disk', remove: async () => {}, itemsAfter: () => { throw new Error('disque débranché'); } };
      await job(h, [broken, h.bucket.shelf]).runNow();
      expect(h.left()).toEqual([1, 2]);
    });

    it('chaque passage reprend le tour du précédent', async () => {
      const h = harness();
      const asked: Array<string | null> = [];
      const endless: KernelShelf = {
        name: 'disk', remove: async () => {},
        async *itemsAfter(after) {
          asked.push(after);
          for (let n = Number.parseInt(after?.split('/')[2] ?? '0', 16) + 1; ; n += 1) yield { key: `kernel/${VAULT}/${hex(n)}`, vaultId: VAULT, itemId: hex(n), files: [] };
        },
      };
      const same = job(h, [endless]);
      await same.runNow();
      await same.runNow();
      expect(asked[0]).toBeNull();
      expect(asked[1]).toMatch(new RegExp(`^kernel/${VAULT}/`));
    });
  });
});
