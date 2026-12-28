/** Le balayage du Kernel a un appelant (#21490) : au démarrage, puis à intervalle régulier. */
import { KernelSweepJob, KERNEL_SWEEP_EVERY_MS } from '../../../jobs/kernel-sweep';
import { fakeKernelPrisma } from '../../../services/kernel/__tests__/kernel-fake-prisma';

const NOW = new Date('2026-12-24T12:00:00Z');

async function harness() {
  const prisma = fakeKernelPrisma();
  const removed: string[] = [];
  const abandon = (clientItemId: string) =>
    prisma.kernelItem.create({ data: { vaultId: 'v', clientItemId, storageKey: `kernel/v/${clientItemId}`, partCount: 1, createdAt: new Date('2026-12-01T00:00:00Z') } });
  const job = new KernelSweepJob(prisma as never, { now: () => NOW, removeFiles: async (keys) => { removed.push(...keys); } });
  return { prisma, removed, abandon, job };
}

describe('la tâche de balayage du Kernel', () => {
  it('efface ce qui est abandonné', async () => {
    const h = await harness();
    await h.abandon('a');
    await h.job.runNow();
    expect(h.prisma.kernelItem.rows).toEqual([]);
    expect(h.removed).toEqual(['kernel/v/a/0']);
  });

  it('part au démarrage, bat ensuite, et s’arrête avec la passerelle', async () => {
    jest.useFakeTimers();
    try {
      const { job } = await harness();
      const run = jest.spyOn(job, 'runNow').mockResolvedValue(undefined);
      job.start();
      expect(run).toHaveBeenCalledTimes(1);
      jest.advanceTimersByTime(KERNEL_SWEEP_EVERY_MS);
      expect(run).toHaveBeenCalledTimes(2);
      job.stop();
      jest.advanceTimersByTime(5 * KERNEL_SWEEP_EVERY_MS);
      expect(run).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });
});
