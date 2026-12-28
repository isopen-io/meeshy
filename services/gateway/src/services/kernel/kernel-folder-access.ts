import type { KernelFolder } from '@meeshy/shared/types/kernel-kept';
import { KernelServiceError } from './kernel-errors';
import type { KernelPrisma } from './kernel-writes';

type Opening = { readonly vaultId: string; readonly openedCategories: readonly string[] };

/**
 * La clé d'un dossier, pour une session qui a le droit d'y toucher : à code propre, il faut l'avoir ouvert.
 *
 * Commencer ou essayer un nouveau code l'exige autant que le poser : ces étapes évaluent un code au choix sous le même
 * identifiant que le code en place, donc sans cette porte elles laissent deviner celui-ci sans un essai compté.
 */
export async function openedFolderKey(prisma: KernelPrisma, { vaultId, openedCategories }: Opening, folder: KernelFolder) {
  const key = await prisma.kernelCategoryKey.findFirst({ where: { vaultId, category: folder } });
  if (key?.mode === 'OWN_CODE' && !openedCategories.includes(folder)) throw new KernelServiceError('SESSION_REQUIRED', { category: folder });
  return key;
}
