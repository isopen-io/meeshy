/**
 * Le balayage du Kernel, planifié (#21490) : au démarrage puis toutes les
 * heures. Plusieurs nœuds peuvent passer ensemble : chaque effacement est
 * conditionnel, un seul l'emporte.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { removeKernelFiles } from '../services/kernel/kernel-effects';
import { sweepKernel, type RemoveKernelFiles } from '../services/kernel/kernel-sweep';
import { processMediaObjectStores } from '../services/storage/objects/mediaObjectStoreFactory';
import { enhancedLogger } from '../utils/logger-enhanced.js';
import { guardedInterval } from '../utils/guarded-timer.js';

const logger = enhancedLogger.child({ module: 'KernelSweepJob' });

export const KERNEL_SWEEP_EVERY_MS = 60 * 60 * 1000;

type Options = { readonly now?: () => Date; readonly removeFiles?: RemoveKernelFiles };

export class KernelSweepJob {
  private interval: NodeJS.Timeout | null = null;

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
    const swept = await sweepKernel(this.prisma, {
      now: this.options.now?.() ?? new Date(),
      removeFiles: this.options.removeFiles ?? ((keys) => removeKernelFiles(processMediaObjectStores().store, keys)),
    });
    if (swept.pendingItems > 0 || swept.sessions > 0) logger.info('Kernel swept', swept);
  }
}
