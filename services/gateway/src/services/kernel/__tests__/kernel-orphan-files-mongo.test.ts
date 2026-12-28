/**
 * Les fichiers du Kernel que plus aucune ligne ne nomme (#26615), sur un MongoDB
 * RÉEL et un vrai disque : la passerelle s'arrête entre la ligne et ses fichiers,
 * et c'est ce que la base répond qui décide de ce qui part.
 *
 * @jest-environment node
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { KernelSweepJob } from '../../../jobs/kernel-sweep';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import { eraseKernelEpoch, interruptedErasures } from '../kernel-erase';
import { KERNEL_ORPHAN_GRACE_MS, sweepOrphanKernelFiles } from '../kernel-orphan-files';
import { removeKernelFiles, retryRefusedFiles } from '../kernel-refused-files';
import type { KernelShelf } from '../kernel-shelves';
import { ME, itemBody, kernelWorld } from './kernel-deposit-world';
import { bucketWorld, diskWorld } from './kernel-stored-world';

jest.setTimeout(120_000);

const SWITCH = 'KERNEL_ORPHAN_ERASE_ENABLED';
/** Plus tard que toute grâce : aucun fichier de ces témoins n'est encore jeune. */
const MUCH_LATER = new Date(Date.now() + 10 * KERNEL_ORPHAN_GRACE_MS);

describeWithMongod('les fichiers du Kernel que plus rien ne nomme, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let databases = 0;
  const closing: Array<() => Promise<unknown>> = [];
  const before = process.env[SWITCH];

  beforeAll(async () => { mongo = await startReplicaSet(); });
  afterEach(() => { if (before === undefined) delete process.env[SWITCH]; else process.env[SWITCH] = before; });
  afterAll(async () => {
    await Promise.all(closing.map((close) => close()));
    await mongo?.stop();
  });

  const client = (url = mongo.url(`orphelins_${(databases += 1)}`)) => {
    const prisma = realPrisma(url);
    closing.push(() => prisma.$disconnect());
    return prisma;
  };

  const world = async () => {
    const disk = await diskWorld();
    closing.push(disk.dispose);
    let stopped = false;
    const store = {
      write: disk.store.write.bind(disk.store), head: disk.store.head.bind(disk.store), read: disk.store.read.bind(disk.store),
      /** Arrêtée, la passerelle n'efface plus rien : ce qui suit la ligne n'a pas lieu. */
      remove: async (key: string) => { if (stopped) throw new Error('la passerelle s’est arrêtée'); await disk.store.remove(key); },
    };
    const w = await kernelWorld({ prisma: client(), store: store as never });
    let added = 0;
    const add = async () => (await w.addWithCode(`element-${(added += 1)}`)).data.id as string;
    const file = (id: string, n = 0) => `kernel/${w.vaultId}/${id}/${n}`;
    const stopDuring = async (run: () => Promise<unknown>) => { stopped = true; try { await run(); } finally { stopped = false; } };
    /** Supprimé, mais la passerelle s'arrête avant ses fichiers. */
    const orphan = async () => {
      const id = await add();
      await stopDuring(() => w.withCode('DELETE', `/kernel/items/${id}`));
      expect(await w.row(id)).toBeNull();
      expect(await disk.has(file(id))).toBe(true);
      return id;
    };
    const sweep = (options: Partial<Parameters<typeof sweepOrphanKernelFiles>[2]> = {}, prisma: Parameters<typeof sweepOrphanKernelFiles>[0] = w.prisma as never) =>
      sweepOrphanKernelFiles(prisma, disk.shelf, { now: MUCH_LATER, apply: true, ...options });
    return { ...w, disk, store, add, file, orphan, stopDuring, sweep };
  };

  describe('la passerelle s’arrête entre la ligne et ses fichiers', () => {
    const job = (w: Awaited<ReturnType<typeof world>>, now: Date) => new KernelSweepJob(w.prisma as never, { now: () => now, store: w.store, shelves: () => [w.disk.shelf] });
    const afterGrace = () => new Date(Date.now() + KERNEL_ORPHAN_GRACE_MS + 60_000);

    it('le balayage qui suit le délai de grâce rend la place, et rien d’autre', async () => {
      process.env[SWITCH] = 'true';
      const w = await world();
      const kept = await w.add();
      const gone = await w.orphan();

      await job(w, new Date()).runNow();
      expect(await w.disk.has(w.file(gone))).toBe(true);
      await job(w, afterGrace()).runNow();
      expect(await w.disk.has(w.file(gone))).toBe(false);
      expect(await readFile(path.join(w.disk.root, w.file(kept)), 'utf8')).toBe('par le code');
      expect(await w.row(kept)).toMatchObject({ state: 'COMMITTED' });
    });

    it.each([undefined, 'false', '1', 'TRUE'])('sans l’accord (%s), il compte et n’efface rien', async (value) => {
      if (value === undefined) delete process.env[SWITCH]; else process.env[SWITCH] = value;
      const w = await world();
      await w.add();
      const gone = await w.orphan();
      await job(w, afterGrace()).runNow();
      expect(await w.disk.has(w.file(gone))).toBe(true);
    });
  });

  it('en comptage seul, dit combien d’éléments, de fichiers et d’octets', async () => {
    const w = await world();
    await w.add();
    const gone = await w.orphan();
    const total = { named: 1, young: 0, orphans: 1, files: 1, bytes: Buffer.byteLength('par le code'), refused: 0, erased: 0, failed: 0 };
    expect(await w.sweep({ apply: false })).toEqual({ report: { applied: false, stopped: null, ...total }, total, next: null });
    expect(await w.disk.has(w.file(gone))).toBe(true);
    expect((await w.sweep()).report).toMatchObject({ applied: true, orphans: 1, erased: 1, stopped: null });
    expect((await w.sweep()).report).toMatchObject({ named: 1, orphans: 0, erased: 0 });
  });

  it('un fichier que le stockage a refusé garde son suivi : compté à part, il n’est pas retenté ici', async () => {
    const w = await world();
    await w.add();
    const gone = await w.orphan();
    const refused = await w.orphan();
    await w.stopDuring(() => removeKernelFiles(w.store, [w.file(refused)], w.prisma as never));
    expect((await w.sweep({ apply: false })).report).toMatchObject({ named: 1, orphans: 1, files: 1, refused: 1 });
    expect((await w.sweep()).report).toMatchObject({ orphans: 1, erased: 1, refused: 1 });
    expect([await w.disk.has(w.file(gone)), await w.disk.has(w.file(refused))]).toEqual([false, true]);
    expect(await retryRefusedFiles(w.store, w.prisma as never, MUCH_LATER)).toEqual({ removed: 1, refused: 0 });
    expect(await w.disk.has(w.file(refused))).toBe(false);
  });

  it('un ajout en cours n’est jamais touché, quel que soit l’âge de ses fichiers, et se finit', async () => {
    const w = await world();
    const coded = (await w.withCode('POST', '/kernel/items', itemBody('avec-code', { partCount: 1 }))).data.id as string;
    await w.withCode('PUT', `/kernel/items/${coded}/parts/0`, Buffer.from('envoyé'));
    const { id: deposited, depositToken } = (await w.start('sans-code')).data;
    await w.part(deposited, depositToken);
    const waiting = await w.add();
    await w.prisma.kernelItem.update({ where: { id: waiting }, data: { state: 'PENDING', depositTokenHash: `attente:1:${waiting}` } });
    const kept = await w.deposit('depose');
    const gone = await w.orphan();

    expect((await w.sweep()).report).toMatchObject({ named: 4, orphans: 1, erased: 1 });
    expect(await w.disk.has(w.file(gone))).toBe(false);
    for (const id of [coded, deposited, waiting, kept]) expect(await w.disk.has(w.file(id))).toBe(true);
    expect((await w.withCode('POST', `/kernel/items/${coded}/commit`)).data).toMatchObject({ state: 'COMMITTED' });
    expect((await w.commit(deposited, depositToken)).data).toMatchObject({ state: 'DEPOSITED' });
  });

  it('un ajout qui commence pendant le passage n’est pas touché', async () => {
    const w = await world();
    await w.add();
    const gone = await w.orphan();
    const during: string[] = [];
    const shelf: KernelShelf = {
      ...w.disk.shelf,
      async *itemsAfter(after) { during.push(await w.add()); yield* w.disk.shelf.itemsAfter(after); during.push(await w.add()); },
      remove: async (key) => { during.push(await w.add()); await w.disk.shelf.remove(key); },
    };
    const { report } = await sweepOrphanKernelFiles(w.prisma as never, shelf, { now: MUCH_LATER, apply: true });
    expect(report).toMatchObject({ named: 2, orphans: 1, erased: 1, stopped: null });
    expect(await w.disk.has(w.file(gone))).toBe(false);
    expect(during).toHaveLength(3);
    for (const id of during) expect(await w.disk.has(w.file(id))).toBe(true);
  });

  it('deux passerelles qui balaient ensemble rendent la même place, sans rien prendre d’autre', async () => {
    const w = await world();
    const kept = [await w.add(), await w.add()];
    const gone = await w.orphan();
    for (const { report } of await Promise.all([w.sweep(), w.sweep()])) expect(report).toMatchObject({ named: 2, failed: 0, stopped: null });
    expect(await w.disk.has(w.file(gone))).toBe(false);
    for (const id of kept) expect(await w.disk.has(w.file(id))).toBe(true);
  });

  it('un fichier plus jeune que la grâce attend, même si rien ne le nomme', async () => {
    const w = await world();
    await w.add();
    const gone = await w.orphan();
    const written = (await w.disk.store.head(w.file(gone)))!.lastModified!.getTime();
    expect((await w.sweep({ now: new Date(written + KERNEL_ORPHAN_GRACE_MS) })).report).toMatchObject({ young: 1, orphans: 0, erased: 0 });
    expect((await w.sweep({ now: new Date(written + KERNEL_ORPHAN_GRACE_MS + 1) })).report).toMatchObject({ young: 0, orphans: 1, erased: 1 });
  });

  it('une part arrivée après sa ligne garde tout l’élément le temps de la grâce', async () => {
    const w = await world();
    await w.add();
    const gone = await w.orphan();
    await w.disk.put(w.file(gone, 1), { at: MUCH_LATER });
    expect((await w.sweep()).report).toMatchObject({ young: 1, orphans: 0, erased: 0 });
    expect(await w.disk.has(w.file(gone))).toBe(true);
  });

  it('un coffre en cours d’effacement garde ses fichiers à la reprise, qui les efface', async () => {
    const w = await world();
    const id = await w.add();
    await w.setVault({ state: 'DESTROYING', opaqueRecord: null, wrappedMasterKey: null, destroyedAt: new Date(), destroyedReason: 'USER_REQUEST' });
    expect((await w.sweep()).report).toMatchObject({ named: 1, orphans: 0 });
    const [erasure] = await interruptedErasures(w.prisma as never, MUCH_LATER);
    await eraseKernelEpoch(w.prisma as never, erasure!, async (keys) => { for (const key of keys) await w.store.remove(key); }, () => new Date());
    expect(await w.disk.has(w.file(id))).toBe(false);
    expect((await w.sweep()).report).toMatchObject({ named: 0, orphans: 0, stopped: null });
  });

  it('les fichiers d’un compte disparu, coffre compris, partent aussi', async () => {
    const w = await world();
    const gone = 'c'.repeat(24);
    await w.add();
    await w.disk.put(`kernel/${gone}/${gone}/0`);
    expect((await w.sweep()).report).toMatchObject({ named: 1, orphans: 1, erased: 1 });
    expect(await w.prisma.kernelVault.findMany({ select: { userId: true } })).toEqual([{ userId: ME }]);
  });

  describe('une base qui ne répond pas, ou mal, n’efface rien', () => {
    const doubt = async () => {
      const w = await world();
      const kept = [await w.add(), await w.add(), await w.add()];
      const gone = await w.orphan();
      const intact = async () => { for (const id of [...kept, gone]) expect(await w.disk.has(w.file(id))).toBe(true); };
      type Query = { readonly args: unknown; readonly query: (args: never) => Promise<never> };
      const answering = (kernelItem: Record<string, (ask: Query) => Promise<unknown>>) =>
        (w.prisma as unknown as ReturnType<typeof realPrisma>).$extends({ query: { kernelItem: kernelItem as never } }) as never;
      return { ...w, kept, gone, intact, answering };
    };

    it('la base est arrêtée', async () => {
      const w = await doubt();
      const down = client('mongodb://127.0.0.1:1/kernel?directConnection=true&serverSelectionTimeoutMS=300');
      await expect(w.sweep({}, down as never)).rejects.toThrow();
      await w.intact();
    });

    it('elle tombe après le compte, à la relecture qui précède l’effacement', async () => {
      const w = await doubt();
      const falling = w.answering({ findFirst: async () => { throw Object.assign(new Error('mongo muet'), { code: 'P1001' }); } });
      expect((await w.sweep({}, falling)).report).toMatchObject({ orphans: 1, erased: 0, stopped: 'P1001' });
      await w.intact();
    });

    it('elle rend une partie des lignes', async () => {
      const w = await doubt();
      const cut = w.answering({ findMany: async ({ args, query }) => ((await query(args as never)) as unknown[]).slice(1) });
      await expect(w.sweep({}, cut)).rejects.toMatchObject({ code: 'partial-answer' });
      await w.intact();
    });

    it('elle en oublie, et le compte aussi : la relecture retrouve la ligne, et tout s’arrête', async () => {
      const w = await doubt();
      const forgotten = w.kept[0]!;
      const without = async ({ args, query }: { args: unknown; query: (args: never) => Promise<never> }) => {
        const { where, ...rest } = args as { where: object };
        return query({ ...rest, where: { AND: [where, { NOT: { id: forgotten } }] } } as never);
      };
      const { report } = await w.sweep({}, w.answering({ findMany: without, count: without }));
      expect(report).toMatchObject({ orphans: 2, stopped: 'line-came-back' });
      for (const id of w.kept) expect(await w.disk.has(w.file(id))).toBe(true);
    });

    it('une ligne nomme ces fichiers sous un autre identifiant', async () => {
      const w = await doubt();
      await w.prisma.kernelItem.update({ where: { id: w.kept[0]! }, data: { storageKey: `kernel/${w.vaultId}/${w.gone}` } });
      expect((await w.sweep()).report).toMatchObject({ orphans: 1, erased: 0, stopped: 'line-came-back' });
      await w.intact();
    });

    it('ce n’est pas la bonne base : elle n’a presque aucun de ces éléments', async () => {
      const w = await doubt();
      expect((await w.sweep({}, client() as never)).report).toMatchObject({ named: 0, orphans: 4, erased: 0, stopped: 'more-orphans-than-items' });
      await w.intact();
      await w.prisma.kernelItem.deleteMany({ where: { id: { in: w.kept.slice(1) } } });
      expect((await w.sweep()).report).toMatchObject({ named: 1, orphans: 3, erased: 0, stopped: 'more-orphans-than-items' });
      await w.intact();
    });
  });

  it('le seau se balaie de la même façon', async () => {
    const w = await world();
    const bucket = bucketWorld();
    const at = new Date(MUCH_LATER.getTime() - 2 * KERNEL_ORPHAN_GRACE_MS);
    const kept = await w.add();
    const gone = await w.orphan();
    const undated = await w.orphan();
    for (const key of [w.file(kept), w.file(gone, 0), w.file(gone, 1), w.file(gone, 2)]) bucket.put(key, { at });
    bucket.put(w.file(undated));
    bucket.put('2026/12/photo.jpg', { at });
    const sweep = (apply: boolean) => sweepOrphanKernelFiles(w.prisma as never, bucket.shelf, { now: MUCH_LATER, apply });

    expect((await sweep(false)).report).toMatchObject({ named: 1, young: 1, orphans: 1, files: 3, bytes: 21, erased: 0 });
    expect(bucket.objects.size).toBe(6);
    expect((await sweep(true)).report).toMatchObject({ orphans: 1, erased: 3 });
    expect([...bucket.objects.keys()].sort()).toEqual(['2026/12/photo.jpg', w.file(kept), w.file(undated)].sort());
  });
});
