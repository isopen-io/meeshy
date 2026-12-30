/**
 * Un élément gardé change de dossier (#26896) : seule la clé qui enveloppe la sienne change. Son contenu, son manifeste
 * et son identifiant restent ; rien n'est lu ni rechiffré ici.
 */
import { isKernelKeptFolder, type KernelKeptFolder } from '@meeshy/shared/types/kernel-kept';
import { KernelServiceError } from './kernel-errors';
import { openedFolderKey } from './kernel-folder-access';
import { isSealedKey } from './kernel-kept-store';
import { settledWrite, unset, type KernelPrisma } from './kernel-writes';

/** Une page de déplacement : au-delà, le client en envoie une autre. */
export const KERNEL_MOVE_MAX_ITEMS = 100;

type MovedItem = { readonly id: string; readonly wrappedDek: string };
export type KernelItemMove = { readonly from: KernelKeptFolder; readonly to: KernelKeptFolder; readonly items: readonly MovedItem[] };

type Opening = { readonly id: string; readonly vaultId: string; readonly epoch: number; readonly expiresAt: Date; readonly openedCategories: readonly string[] };

const OBJECT_ID = /^[a-f0-9]{24}$/;
const refuse = (reason: string): never => { throw new KernelServiceError('INVALID_INPUT', { reason }); };

const readMoved = (value: unknown): MovedItem => {
  const { id, wrappedDek } = (value ?? {}) as Record<string, unknown>;
  return typeof id === 'string' && OBJECT_ID.test(id) && isSealedKey(wrappedDek) ? { id, wrappedDek } : refuse('items');
};

export function readItemMove({ from, to, items }: Readonly<Record<string, unknown>>): KernelItemMove {
  if (!isKernelKeptFolder(from) || !isKernelKeptFolder(to) || from === to) return refuse('folder');
  if (!Array.isArray(items) || items.length === 0 || items.length > KERNEL_MOVE_MAX_ITEMS) return refuse('items');
  const moved = items.map(readMoved);
  if (new Set(moved.map(({ id }) => id)).size !== moved.length) return refuse('items');
  return { from, to, items: moved };
}

/**
 * Déplace ce qui peut l'être et le nomme. Restent à leur place : un ajout en cours, un dépôt dont la clé n'est pas encore
 * convertie, un élément déjà déplacé ou effacé. La session s'ÉCRIT dans la même transaction, d'une valeur neuve : le code
 * d'un dossier posé au même instant par un autre appareil la referme, et l'un des deux se rejoue.
 */
export async function moveKeptItems(prisma: KernelPrisma, session: Opening, { from, to, items }: KernelItemMove): Promise<{ moved: string[] }> {
  let moved: string[] = [];
  await settledWrite(prisma, async (tx) => {
    moved = [];
    const live = await tx.kernelSession.findUnique({ where: { id: session.id }, select: { openedCategories: true } });
    if (!live) throw new KernelServiceError('SESSION_REQUIRED');
    await tx.kernelSession.updateMany({ where: { id: session.id }, data: { expiresAt: new Date(session.expiresAt.getTime() + 1) } });
    for (const folder of [from, to]) {
      const key = await openedFolderKey(tx, { vaultId: session.vaultId, openedCategories: live.openedCategories }, folder);
      if (!key || key.epoch !== session.epoch) refuse('folder-not-ready');
    }
    for (const { id, wrappedDek } of items) {
      const { count } = await tx.kernelItem.updateMany({
        where: { id, vaultId: session.vaultId, epoch: session.epoch, category: from, state: { in: ['COMMITTED', 'DEPOSITED'] }, AND: [unset('depositKeyId')] },
        data: { category: to, wrappedDek },
      });
      if (count === 1) moved.push(id);
    }
    return { count: moved.length };
  });
  return { moved };
}

