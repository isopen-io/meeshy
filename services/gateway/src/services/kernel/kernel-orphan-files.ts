/**
 * Les fichiers du Kernel que plus aucune ligne ne nomme (#26615).
 *
 * Un élément supprimé perd sa ligne d'abord, ses fichiers ensuite. Une passerelle
 * qui s'arrête entre les deux laisse des fichiers que rien ne cherche : chiffrés,
 * leur clé partie avec la ligne, ils ne prennent que de la place.
 *
 * Ici, se tromper détruirait ce que quelqu'un garde ; ne rien faire ne coûte que de
 * la place. Donc on lit les fichiers PUIS les lignes (une ligne naît avant ses
 * fichiers), tout se juge avant le premier effacement, et le moindre doute arrête.
 */
import { enhancedLogger } from '../../utils/logger-enhanced';
import type { KernelShelf, StoredKernelItem } from './kernel-shelves';
import type { KernelPrisma } from './kernel-writes';

const logger = enhancedLogger.child({ module: 'KernelOrphanFiles' });

/**
 * Un ajout en cours a sa ligne, et ne dure pas plus d'un jour : la grâce ne sert que si la base se trompe. Une semaine couvre
 * une base remise à la veille, où les éléments ajoutés depuis n'ont plus de ligne : le temps de s'en apercevoir.
 */
export const KERNEL_ORPHAN_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
/** Ce qu'un passage parcourt de dossiers et de fichiers ; le suivant reprend là. */
const PASS_SIZE = 10_000;
/** Ce qu'un passage passe à effacer : un seau muet met trente secondes à refuser un fichier. */
const PASS_MS = 10 * 60 * 1000;
const BATCH = 500;

type Lines = Pick<KernelPrisma, 'kernelItem'>;

/** Un tour du support, tranche après tranche : le dernier élément vu, et ce que le tour a compté jusque-là. */
export type KernelOrphanRound = { readonly after: string; readonly named: number; readonly orphans: number };

export type KernelOrphanReport = {
  readonly applied: boolean;
  /** Des éléments : nommés par une ligne, sans ligne mais trop jeunes, sans ligne depuis plus longtemps que la grâce. */
  readonly named: number;
  readonly young: number;
  readonly orphans: number;
  /** Ce que ces derniers occupent, et ce qui en est parti, en fichiers. */
  readonly files: number;
  readonly bytes: number;
  readonly erased: number;
  readonly failed: number;
  /** Ce qui a empêché d'aller au bout, ou l'aurait empêché ; `null` : rien. */
  readonly stopped: string | null;
};

/** L'effacement attend l'accord du porteur : sans la valeur exacte `true`, on compte. */
export const kernelOrphanEraseArmed = (env: Readonly<Record<string, string | undefined>> = process.env): boolean =>
  env.KERNEL_ORPHAN_ERASE_ENABLED === 'true';

/** Pour le journal : jamais le message, qui peut porter le chemin d'un coffre. */
export function kernelOrphanReason(error: unknown): string {
  const { code, name } = (error ?? {}) as { readonly code?: unknown; readonly name?: unknown };
  return String(code ?? name ?? 'unknown');
}

async function nextSlice(shelf: KernelShelf, after: string | null, size: number) {
  const items: StoredKernelItem[] = [];
  let seen = 0;
  let last = after;
  for await (const item of shelf.itemsAfter(after)) {
    if (seen >= size) return { items, last };
    seen += 1 + item.files.length;
    last = item.key;
    if (item.files.length > 0) items.push(item);
  }
  return { items, last: null };
}

/** Les éléments qui ont encore leur ligne, quel que soit son état. Deux réponses qui diffèrent : aucune n'est crue. */
async function idsWithLine(prisma: Lines, items: readonly StoredKernelItem[]): Promise<ReadonlySet<string>> {
  const found = new Set<string>();
  for (let from = 0; from < items.length; from += BATCH) {
    const where = { id: { in: items.slice(from, from + BATCH).map(({ itemId }) => itemId) } };
    const [rows, count] = await Promise.all([prisma.kernelItem.findMany({ where, select: { id: true } }), prisma.kernelItem.count({ where })]);
    if (rows.length !== count) throw Object.assign(new Error('Kernel items: the database gave two answers'), { code: 'partial-answer' });
    rows.forEach(({ id }) => found.add(id));
  }
  return found;
}

async function hasLine(prisma: Lines, { key, vaultId, itemId }: StoredKernelItem): Promise<boolean> {
  return (await prisma.kernelItem.findFirst({ where: { OR: [{ id: itemId }, { vaultId, storageKey: key }] }, select: { id: true } })) !== null;
}

/** La ligne se relit avant chaque élément : un `_id` disparu ne revient jamais, donc la retrouver dément tout le compte. */
async function eraseOrphans(prisma: Lines, shelf: KernelShelf, orphans: readonly StoredKernelItem[]): Promise<Pick<KernelOrphanReport, 'erased' | 'failed' | 'stopped'>> {
  const startedAt = Date.now();
  const refusals: string[] = [];
  let erased = 0;
  const end = (stopped: string | null) => {
    if (refusals.length > 0) logger.warn('Kernel orphan files not erased, left to the next round', { shelf: shelf.name, files: refusals.length, reasons: [...new Set(refusals)] });
    return { erased, failed: refusals.length, stopped };
  };
  for (const item of orphans) {
    try {
      if (await hasLine(prisma, item)) return end('line-came-back');
    } catch (error) {
      return end(kernelOrphanReason(error));
    }
    for (const { key } of item.files) {
      if (Date.now() - startedAt > PASS_MS) return end('time');
      try {
        await shelf.remove(key);
        erased += 1;
      } catch (error) {
        refusals.push(kernelOrphanReason(error));
      }
    }
  }
  return end(null);
}

/**
 * Une tranche du support : compte ce qui n'a plus de ligne, et l'efface si `apply`. Rend où reprendre, ou `null` au bout du
 * tour. Une lecture qui échoue lève, et rien n'est parti.
 */
export async function sweepOrphanKernelFiles(
  prisma: Lines,
  shelf: KernelShelf,
  { now, apply, round, passSize = PASS_SIZE }: { readonly now: Date; readonly apply: boolean; readonly round?: KernelOrphanRound; readonly passSize?: number },
): Promise<{ readonly report: KernelOrphanReport; readonly next: KernelOrphanRound | null }> {
  const { items, last } = await nextSlice(shelf, round?.after ?? null, passSize);
  const withLine = await idsWithLine(prisma, items);
  const lineless = items.filter(({ itemId }) => !withLine.has(itemId));
  const oldBefore = now.getTime() - KERNEL_ORPHAN_GRACE_MS;
  const orphans = lineless.filter(({ files }) => files.every(({ lastModified }) => lastModified !== null && lastModified.getTime() < oldBefore));

  const named = items.length - lineless.length;
  const soFar = { named: (round?.named ?? 0) + named, orphans: (round?.orphans ?? 0) + orphans.length };
  // Un arrêt au mauvais moment laisse un élément, pas la moitié d'un support : c'est la base qui n'est pas la bonne.
  const doubtful = soFar.orphans > soFar.named;
  const outcome = apply && !doubtful
    ? await eraseOrphans(prisma, shelf, orphans)
    : { erased: 0, failed: 0, stopped: doubtful ? 'more-orphans-than-items' : null };

  const files = orphans.flatMap((item) => item.files);
  const bytes = files.reduce((total, { size = 0 }) => total + size, 0);
  return {
    report: { applied: apply, named, young: lineless.length - orphans.length, orphans: orphans.length, files: files.length, bytes, ...outcome },
    next: last === null ? null : { after: last, ...soFar },
  };
}
