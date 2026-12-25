/**
 * La reprise d'un effacement du Kernel interrompu (#26093).
 *
 * Une passerelle qui s'arrête pendant un effacement laisse le coffre en
 * DESTROYING : son propriétaire ne peut pas en recréer un, et ses fichiers
 * chiffrés restent stockés. Au démarrage puis toutes les cinq minutes, ce job
 * finit l'effacement demandé, borné à son époque. Il n'efface rien que son
 * propriétaire, ou l'échelle d'échecs, n'ait déjà décidé d'effacer, et prévient
 * le propriétaire comme l'aurait fait la requête interrompue. Il envoie aussi
 * l'annonce d'un effacement clos que personne n'a eu le temps de dire (#26096).
 *
 * Un nœud à la fois par coffre (`SET NX`) ; sans magasin de verrous, il passe
 * quand même : l'effacement se rejoue sans dommage. Les deux premières minutes
 * appartiennent à la requête qui mène l'effacement.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { KERNEL_DESTROY_AT } from '@meeshy/shared/utils/kernel-attempt-policy';
import { getCacheStore, type CacheStore } from '../services/CacheStore.js';
import { announceErased, resumeErasureNotices } from '../services/kernel/kernel-erasure-notice';
import { eraseKernelEpoch, interruptedErasures, type KernelErasure } from '../services/kernel/kernel-erase';
import { removeKernelFiles } from '../services/kernel/kernel-refused-files';
import type { KernelNotices } from '../services/kernel/KernelVaultService';
import { processMediaObjectStores } from '../services/storage/objects/mediaObjectStoreFactory';
import { enhancedLogger } from '../utils/logger-enhanced.js';
import { guardedInterval } from '../utils/guarded-timer.js';

const logger = enhancedLogger.child({ module: 'KernelEraseResumeJob' });

export const KERNEL_ERASE_RESUME_EVERY_MS = 5 * 60 * 1000;
export const KERNEL_ERASE_GRACE_MS = 2 * 60 * 1000;
const CLAIM_TTL_SECONDS = 15 * 60;

type Options = {
  readonly now?: () => Date;
  readonly claims?: Pick<CacheStore, 'setnx' | 'del'>;
  /** Prévient le propriétaire d'un effacement que la reprise a fini. */
  readonly notices: KernelNotices;
  readonly removeFiles?: (keys: readonly string[]) => Promise<void>;
};

export class KernelEraseResumeJob {
  private interval: NodeJS.Timeout | null = null;

  constructor(private readonly prisma: PrismaClient, private readonly options: Options) {}

  start(): void {
    if (this.interval) return;
    const run = () => this.runNow();
    void run().catch((error) => logger.error('Kernel erase resume failed', error));
    this.interval = guardedInterval({ name: 'kernel-erase-resume', everyMs: KERNEL_ERASE_RESUME_EVERY_MS, logger, run });
    this.interval.unref?.();
  }

  stop(): void {
    if (!this.interval) return;
    clearInterval(this.interval);
    this.interval = null;
  }

  async runNow(): Promise<void> {
    const erasures = await interruptedErasures(this.prisma, new Date(this.now().getTime() - KERNEL_ERASE_GRACE_MS));
    for (const erasure of erasures) await this.resume(erasure);
    await resumeErasureNotices(this.prisma, this.options.notices, this.now);
  }

  /** Relue à chaque étape : une passe peut durer. */
  private readonly now = (): Date => this.options.now?.() ?? new Date();

  private async resume(erasure: KernelErasure): Promise<void> {
    const claims = this.options.claims ?? getCacheStore();
    const key = `kernel:erase-resume:${erasure.vaultId}:${erasure.epoch}`;
    const mine = await claims.setnx(key, '1', CLAIM_TTL_SECONDS).catch(() => true);
    if (!mine) return;
    try {
      const removeFiles = this.options.removeFiles ?? ((keys: readonly string[]) => removeKernelFiles(processMediaObjectStores().store, keys, this.prisma, this.now()));
      const notice = await eraseKernelEpoch(this.prisma, erasure, removeFiles, this.now);
      if (!notice) return;
      await announceErased(this.prisma, this.options.notices, notice, { context: null, destroyAt: KERNEL_DESTROY_AT, now: this.now() });
      logger.info('Interrupted Kernel erasure finished', { vaultId: erasure.vaultId, epoch: erasure.epoch });
    } catch (error) {
      logger.error('Interrupted Kernel erasure still unfinished', error, { vaultId: erasure.vaultId, epoch: erasure.epoch });
    } finally {
      await claims.del(key).catch(() => undefined);
    }
  }
}
