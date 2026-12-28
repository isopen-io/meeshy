/** Un fichier que le stockage refuse d'effacer se retente jusqu'à disparaître (#26095). */
import { KernelSweepJob } from '../../../jobs/kernel-sweep';
import { eraseKernelOf } from '../eraseKernelOf';
import { eraseKernelEpoch } from '../kernel-erase';
import { refusedFileWaitMs, removeKernelFiles, retryRefusedFiles } from '../kernel-refused-files';
import { fakeKernelPrisma } from './kernel-fake-prisma';

const NOW = new Date('2026-12-25T10:00:00Z');
const HOUR = 3600_000;
const USER = '64b000000000000000000001';
const later = (hours: number) => new Date(NOW.getTime() + hours * HOUR);

function world() {
  const prisma = fakeKernelPrisma();
  const stored = new Set(['kernel/v/a/0', 'kernel/v/a/1', 'kernel/v/b/0']);
  const refusing = new Set<string>();
  const store = { async remove(key: string) { if (refusing.has(key)) throw new Error('stockage muet'); stored.delete(key); } };
  const remove = (keys: readonly string[]) => removeKernelFiles(store, keys, prisma as never, NOW);
  return { prisma, stored, refusing, store, remove, traces: () => prisma.kernelRefusedFile.rows };
}

async function erasing(w: ReturnType<typeof world>) {
  const vault = await w.prisma.kernelVault.create({ data: { userId: USER, state: 'DESTROYING', epoch: 1 } });
  for (const [n, name] of ['a', 'b'].entries()) {
    await w.prisma.kernelItem.create({ data: { vaultId: vault.id, clientItemId: name, storageKey: `kernel/v/${name}`, partCount: 2 - n, epoch: 1 } });
  }
  return { vaultId: vault.id as string, userId: USER, epoch: 1, erasedAt: NOW, reason: 'USER_REQUEST' };
}

describe('un fichier du Kernel que le stockage refuse d’effacer', () => {
  it('refusé, puis accepté au passage suivant : il disparaît, et sa trace avec lui', async () => {
    const w = world();
    w.refusing.add('kernel/v/a/0');
    await w.remove(['kernel/v/a/0', 'kernel/v/a/1']);
    expect([...w.stored]).toEqual(['kernel/v/a/0', 'kernel/v/b/0']);
    expect(w.traces().map(({ key }) => key)).toEqual(['kernel/v/a/0']);
    w.refusing.clear();
    await new KernelSweepJob(w.prisma as never, { now: () => NOW, store: w.store }).runNow();
    expect([...w.stored]).toEqual(['kernel/v/b/0']);
    expect(w.traces()).toEqual([]);
  });

  it('toujours refusé, il attend de plus en plus et laisse passer les autres', async () => {
    const w = world();
    w.refusing.add('kernel/v/a/0').add('kernel/v/b/0');
    await w.remove(['kernel/v/a/0', 'kernel/v/b/0']);
    w.refusing.delete('kernel/v/b/0');
    expect(await retryRefusedFiles(w.store, w.prisma as never, NOW)).toEqual({ removed: 1, refused: 1 });
    expect(await retryRefusedFiles(w.store, w.prisma as never, NOW)).toEqual({ removed: 0, refused: 0 });
    expect(await retryRefusedFiles(w.store, w.prisma as never, later(1))).toEqual({ removed: 0, refused: 1 });
    expect(w.traces()[0]).toMatchObject({ tries: 3, retryAt: later(3) });
    expect([1, 2, 3, 40].map((tries) => refusedFileWaitMs(tries) / HOUR)).toEqual([1, 2, 4, 24]);
  });

  it('ne retient ni la fin de l’effacement, ni la recréation du Kernel', async () => {
    const w = world();
    const erasure = await erasing(w);
    w.refusing.add('kernel/v/a/1');
    expect(await eraseKernelEpoch(w.prisma as never, erasure, w.remove, () => NOW)).not.toBeNull();
    expect(w.prisma.kernelVault.rows[0].state).toBe('DESTROYED');
    expect(w.prisma.kernelItem.rows).toEqual([]);
    expect(w.traces().map(({ key }) => key)).toEqual(['kernel/v/a/1']);
  });

  it('sans trace possible, l’effacement s’arrête et se reprendra : la ligne nomme encore le fichier', async () => {
    const w = world();
    const erasure = await erasing(w);
    w.refusing.add('kernel/v/a/1');
    w.prisma.kernelRefusedFile.createMany = async () => { throw new Error('mongo muet'); };
    await expect(eraseKernelEpoch(w.prisma as never, erasure, w.remove, () => NOW)).rejects.toThrow('mongo muet');
    expect(w.prisma.kernelItem.rows).toHaveLength(2);
    expect(w.prisma.kernelVault.rows[0].state).toBe('DESTROYING');
  });

  it('un compte supprimé laisse la trace de ses fichiers refusés, sans son nom, et aucune annonce', async () => {
    const w = world();
    const { vaultId } = await erasing(w);
    await w.prisma.kernelErasureNotice.create({ data: { vaultId, userId: USER, epoch: 1, reason: 'FAILURES', erasedAt: NOW, dueAt: NOW } });
    w.refusing.add('kernel/v/b/0');
    await eraseKernelOf(w.prisma as never, USER, w.store);
    expect(w.traces().map(({ key }) => key)).toEqual(['kernel/v/b/0']);
    expect(JSON.stringify(w.traces())).not.toContain(USER);
    expect(w.prisma.kernelErasureNotice.rows).toEqual([]);
  });

  it('tant que sa ligne existe, le fichier ne se retente pas : il a pu être renvoyé', async () => {
    const w = world();
    const id = 'c'.repeat(24);
    const key = `kernel/v/${id}/0`;
    await w.prisma.kernelItem.create({ data: { id, vaultId: 'v', clientItemId: 'c', storageKey: `kernel/v/${id}`, partCount: 1 } });
    w.stored.add(key);
    w.refusing.add(key);
    await w.remove([key]);
    w.refusing.clear();
    await retryRefusedFiles(w.store, w.prisma as never, NOW);
    expect(w.stored.has(key)).toBe(true);
    await w.prisma.kernelItem.deleteMany({ where: { id } });
    await retryRefusedFiles(w.store, w.prisma as never, later(24));
    expect(w.stored.has(key)).toBe(false);
    expect(w.traces()).toEqual([]);
  });

  it('un compte supprimé pendant que son effacement se clôt ne laisse aucune annonce', async () => {
    const w = world();
    const erasure = await erasing(w);
    const close = w.prisma.kernelItem.findMany;
    w.prisma.kernelItem.findMany = async (args: any) => {
      w.prisma.kernelItem.findMany = close;
      await eraseKernelEpoch(w.prisma as never, erasure, w.remove, () => NOW);
      return close(args);
    };
    await eraseKernelOf(w.prisma as never, USER, w.store);
    expect(w.prisma.kernelErasureNotice.rows).toEqual([]);
  });

  it('des traces illisibles n’empêchent pas le balayage', async () => {
    const w = world();
    await w.prisma.kernelSession.create({ data: { expiresAt: later(-1) } });
    w.prisma.kernelRefusedFile.findMany = async () => { throw new Error('mongo muet'); };
    await new KernelSweepJob(w.prisma as never, { now: () => NOW, store: w.store }).runNow();
    expect(w.prisma.kernelSession.rows).toEqual([]);
  });
});
