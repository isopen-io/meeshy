/**
 * Le balayage du Kernel, planifié (#21490) : au démarrage puis toutes les
 * heures. Plusieurs nœuds peuvent passer ensemble : chaque effacement est
 * conditionnel, un seul l'emporte. Il retente aussi les fichiers que le stockage
 * a refusé d'effacer (#26095), et compte ceux que plus aucune ligne ne nomme
 * (#26615) ; il ne les efface que si `KERNEL_ORPHAN_ERASE_ENABLED` vaut `true`.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { kernelOrphanEraseArmed, kernelOrphanReason, sweepOrphanKernelFiles, type KernelOrphanRound } from '../services/kernel/kernel-orphan-files';
import { removeKernelFiles, retryRefusedFiles } from '../services/kernel/kernel-refused-files';
import { kernelShelves, type KernelShelf } from '../services/kernel/kernel-shelves';
import { sweepKernel, type RemoveKernelFiles } from '../services/kernel/kernel-sweep';
import type { MediaObjectStore } from '../services/storage/objects/MediaObjectStore';
import { processMediaObjectStores } from '../services/storage/objects/mediaObjectStoreFactory';
import { enhancedLogger } from '../utils/logger-enhanced.js';
import { guardedInterval } from '../utils/guarded-timer.js';

const logger = enhancedLogger.child({ module: 'KernelSweepJob' });

export const KERNEL_SWEEP_EVERY_MS = 60 * 60 * 1000;

type Options = {
  readonly now?: () => Date;
  readonly removeFiles?: RemoveKernelFiles;
  readonly store?: Pick<MediaObjectStore, 'remove'>;
  readonly shelves?: () => readonly KernelShelf[];
};

export class KernelSweepJob {
  private interval: NodeJS.Timeout | null = null;
  /** Où en est le tour de chaque support ; un redémarrage le recommence. */
  private readonly rounds = new Map<KernelShelf['name'], KernelOrphanRound | null>();

  constructor(private readonly prisma: PrismaClient, private readonly options: Options = {}) {}

  start(): void {
    if (this.interval) return;
    const run = () => this.runNow();
    void run().catch((error) => logger.error('Kernel sweep failed', error));
    this.interval = guardedInterval({ name: 'kernel-sweep', everyMs: KERNEL_SWEEP_EVERY_MS, logger, run });
    this.interval.unref?.();
  }

  stop(): void {
    if (!this.interval) return;
    clearInterval(this.interval);
    this.interval = null;
  }

  async runNow(): Promise<void> {
    const now = this.options.now?.() ?? new Date();
    const store = { remove: (key: string) => (this.options.store ?? processMediaObjectStores().store).remove(key) };
    const swept = await sweepKernel(this.prisma, {
      now,
      removeFiles: this.options.removeFiles ?? ((keys) => removeKernelFiles(store, keys, this.prisma, now)),
    });
    if (swept.pendingItems > 0 || swept.sessions > 0) logger.info('Kernel swept', swept);
    // En dernier : un stockage lent ne retarde pas ce qui expire.
    const refused = await retryRefusedFiles(store, this.prisma, now).catch((error: unknown) => {
      logger.error('Kernel refused files not retried', error);
      return null;
    });
    if (refused && refused.removed + refused.refused > 0) logger.info('Kernel refused files retried', refused);
    for (const shelf of this.options.shelves?.() ?? kernelShelves(processMediaObjectStores())) await this.sweepOrphans(shelf, now);
  }

  /** Une tranche ne dit rien du reste : sa ligne se donne pour partielle, et seule la dernière du tour porte un `total`. */
  private async sweepOrphans(shelf: KernelShelf, now: Date): Promise<void> {
    const apply = kernelOrphanEraseArmed();
    try {
      const { report: { stopped }, total, next } = await sweepOrphanKernelFiles(this.prisma, shelf, { now, apply, round: this.rounds.get(shelf.name) ?? undefined });
      this.rounds.set(shelf.name, next);
      if (total.named + total.young + total.orphans + total.refused === 0) return;
      const said = next === null ? { round: 'complete', total } : { round: 'partial', soFar: total };
      const what = `Kernel orphan files, ${said.round} count${apply ? '' : ', nothing erased (KERNEL_ORPHAN_ERASE_ENABLED is not true)'}`;
      logger[stopped === null ? 'info' : 'warn'](what, { shelf: shelf.name, applied: apply, stopped, ...said });
    } catch (error) {
      logger.error('Kernel orphan files not read, nothing erased', undefined, { shelf: shelf.name, reason: kernelOrphanReason(error) });
    }
  }
}
