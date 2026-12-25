/**
 * Les fichiers du Kernel que le stockage refuse d'effacer (#26095). Leurs clés
 * de déchiffrement sont déjà parties : ils sont illisibles, mais encore stockés.
 * Chaque refus laisse une trace, retentée jusqu'à la disparition du fichier. Il
 * ne retient donc ni l'effacement en cours, ni la recréation du Kernel.
 */
import { enhancedLogger } from '../../utils/logger-enhanced';
import type { MediaObjectStore } from '../storage/objects/MediaObjectStore';
import type { KernelPrisma } from './kernel-writes';

const logger = enhancedLogger.child({ module: 'KernelRefusedFiles' });

const HOUR_MS = 60 * 60 * 1000;
const LONGEST_WAIT_MS = 24 * HOUR_MS;
const BATCH = 200;

type Remover = Pick<MediaObjectStore, 'remove'>;
type Traces = Pick<KernelPrisma, 'kernelRefusedFile'>;
type Retried = Pick<KernelPrisma, 'kernelRefusedFile' | 'kernelItem'>;

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** L'attente double à chaque refus, jusqu'à un essai par jour. */
export function refusedFileWaitMs(tries: number): number {
  return Math.min(HOUR_MS * 2 ** Math.max(0, tries - 1), LONGEST_WAIT_MS);
}

/**
 * Efface les parts d'un fichier du Kernel ; un refus se note et ne retient pas
 * les autres. Un refus qui ne peut pas se noter lève : mieux vaut un effacement
 * à reprendre qu'un fichier que plus rien ne nomme.
 */
export async function removeKernelFiles(store: Remover, keys: readonly string[], traces: Traces, now: Date = new Date()): Promise<void> {
  const refused: string[] = [];
  for (const key of keys) {
    try {
      await store.remove(key);
    } catch (error) {
      logger.warn('kernel blob not removed', { key, error: messageOf(error) });
      refused.push(key);
    }
  }
  if (refused.length > 0) await traces.kernelRefusedFile.createMany({ data: refused.map((key) => ({ key, tries: 1, retryAt: now })) });
}

/** `kernel/<coffre>/<élément>/<n>` */
const ITEM_OF_KEY = /^kernel\/[^/]+\/([0-9a-f]{24})\/\d+$/;

/** La ligne nomme encore ce fichier : son effacement n'a pas abouti, et le fichier a pu être renvoyé depuis. */
async function isStillNamed(traces: Retried, key: string): Promise<boolean> {
  const id = ITEM_OF_KEY.exec(key)?.[1];
  return id !== undefined && (await traces.kernelItem.findUnique({ where: { id }, select: { id: true } })) !== null;
}

/** Retente les fichiers refusés dont l'heure est venue, les plus anciens d'abord. */
export async function retryRefusedFiles(store: Remover, traces: Retried, now: Date): Promise<{ readonly removed: number; readonly refused: number }> {
  const due = await traces.kernelRefusedFile.findMany({ where: { retryAt: { lte: now } }, orderBy: { retryAt: 'asc' }, take: BATCH });
  const counts = { removed: 0, refused: 0 };
  for (const { id, key, tries } of due) {
    if (await isStillNamed(traces, key)) {
      await traces.kernelRefusedFile.updateMany({ where: { id }, data: { retryAt: new Date(now.getTime() + LONGEST_WAIT_MS) } });
      continue;
    }
    try {
      await store.remove(key);
    } catch (error) {
      counts.refused += 1;
      logger.warn('kernel blob still not removed', { key, tries: tries + 1, error: messageOf(error) });
      await traces.kernelRefusedFile.updateMany({ where: { id }, data: { tries: tries + 1, retryAt: new Date(now.getTime() + refusedFileWaitMs(tries)) } });
      continue;
    }
    await traces.kernelRefusedFile.deleteMany({ where: { id } });
    counts.removed += 1;
  }
  return counts;
}
