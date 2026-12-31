/** Ce qu'un appareil dépose pour créer un Kernel ou changer un code : lu et vérifié sans toucher à la base. */
import { KERNEL_CATEGORIES, type KernelCategory, type KernelSeparateFolder } from '@meeshy/shared/types/kernel-kept';
import { KernelServiceError } from './kernel-errors';
import { isSealedKey, readKeptFolderKey } from './kernel-kept-store';

/** La forme du code, que l'appareil déclare : la passerelle ne voit jamais le code, elle ne peut ni la vérifier ni s'y fier (#22929). */
export const KERNEL_CODE_KINDS = ['digits', 'alphanumeric'] as const;
export type KernelCodeKind = (typeof KERNEL_CODE_KINDS)[number];

/** Une valeur inconnue se lit comme une absence : le pavé garde alors sa bascule. */
export const readCodeKind = (value: unknown): KernelCodeKind | null => KERNEL_CODE_KINDS.find((kind) => kind === value) ?? null;

/** Ce que l'état en dit : rien tant que l'appareil ne l'a pas déclarée. */
export const servedCodeKind = (value: unknown): { readonly codeKind?: KernelCodeKind } => {
  const codeKind = readCodeKind(value);
  return codeKind ? { codeKind } : {};
};

export type KernelSetupInput = {
  readonly registrationRecord: string;
  readonly wrappedMasterKey: string;
  readonly categories: ReadonlyArray<{ category: string; wrappedKey: string }>;
  readonly folders?: ReadonlyArray<{ folder: string; wrappedKey: string }>;
  readonly epoch?: unknown;
  readonly codeKind?: unknown;
};

export type KernelCodeInput = {
  readonly target: 'VAULT' | KernelCategory | KernelSeparateFolder;
  readonly mode?: 'INHERITED' | 'OWN_CODE';
  readonly registrationRecord?: string | null;
  readonly wrappedKey: string;
  /** D'un dossier à code propre : sa clé, scellée aussi sous MK seule (#26902). Absente chez un client d'avant. */
  readonly recoveryKey?: unknown;
  /** Du code du COFFRE seulement ; ignorée pour un dossier. */
  readonly codeKind?: unknown;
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
