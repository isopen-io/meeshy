/** Ce qu'un appareil dépose pour créer un Kernel ou changer un code : lu et vérifié sans toucher à la base. */
import { KERNEL_CATEGORIES, type KernelCategory } from '@meeshy/shared/types/kernel-kept';
import { KernelServiceError } from './kernel-errors';
import { isSealedKey, readKeptFolderKey } from './kernel-kept-store';

export type KernelSetupInput = {
  readonly registrationRecord: string;
  readonly wrappedMasterKey: string;
  readonly categories: ReadonlyArray<{ category: string; wrappedKey: string }>;
  readonly folders?: ReadonlyArray<{ folder: string; wrappedKey: string }>;
  readonly epoch?: unknown;
};

export type KernelCodeInput = {
  readonly target: 'VAULT' | KernelCategory;
  readonly mode?: 'INHERITED' | 'OWN_CODE';
  readonly registrationRecord?: string | null;
  readonly wrappedKey: string;
};

/** Les clés d'une création ; `sealed` les aligne dans un ordre fixe, pour l'empreinte de l'essai (#26067). */
export function readSetupKeys({ wrappedMasterKey, categories, folders }: KernelSetupInput) {
  if (!isSealedKey(wrappedMasterKey)) throw new KernelServiceError('INVALID_INPUT', { reason: 'wrappedMasterKey' });
  const byCategory = new Map(categories.map((c) => [c.category, c.wrappedKey]));
  if (!KERNEL_CATEGORIES.every((c) => isSealedKey(byCategory.get(c)))) throw new KernelServiceError('INVALID_INPUT', { reason: 'categories' });
  const kept = readKeptFolderKey(folders ?? []);
  if (kept === undefined) throw new KernelServiceError('INVALID_INPUT', { reason: 'folders' });
  return { byCategory, kept, sealed: [wrappedMasterKey, ...KERNEL_CATEGORIES.map((c) => byCategory.get(c)!), kept?.wrappedKey ?? ''] };
}
