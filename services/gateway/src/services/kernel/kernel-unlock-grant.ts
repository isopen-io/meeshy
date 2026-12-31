/** Ce qu'une ouverture réussie remet à l'appareil : les clés enveloppées de CETTE porte, jamais celles d'une autre. */
import { isKernelCategory, isKernelSeparateFolder } from '@meeshy/shared/types/kernel-kept';
import type { KernelCategoryKey, KernelVault } from '@meeshy/shared/prisma/client';
import type { KernelTarget, KernelUnlockSuccess } from './KernelVaultService';
import { depositGrant } from './kernel-deposit-store';
import { recoverableState } from './kernel-folder-recovery';
import { keptFolderKeys } from './kernel-kept-store';
import type { KernelSession } from './kernel-session';

type Door = { readonly vault: KernelVault; readonly keys: readonly KernelCategoryKey[]; readonly target: KernelTarget };

export function unlockGrant(session: KernelSession, { vault, keys, target }: Door): KernelUnlockSuccess {
  const deposit = depositGrant(vault, keys, target);
  if (isKernelSeparateFolder(target)) {
    const key = keys.find(({ category, epoch }) => category === target && epoch === vault.epoch);
    return { ...session, target, wrappedMasterKey: null, categories: [], folders: key ? [{ folder: target, mode: 'OWN_CODE', wrappedKey: key.wrappedKey, ...recoverableState(key) }] : [], deposit };
  }
  if (target !== 'VAULT') {
    const key = keys.find(({ category }) => category === target);
    return { ...session, target, wrappedMasterKey: null, categories: key ? [{ category: target, mode: 'OWN_CODE', wrappedKey: key.wrappedKey, ...recoverableState(key) }] : [], folders: [], deposit };
  }
  return {
    ...session,
    target,
    wrappedMasterKey: vault.wrappedMasterKey,
    categories: keys.flatMap((k) => (isKernelCategory(k.category) ? [{
      category: k.category,
      mode: k.mode === 'OWN_CODE' ? 'OWN_CODE' : 'INHERITED',
      // La clé d'une catégorie à code propre ne sort qu'à l'ouverture de CETTE catégorie.
      wrappedKey: k.mode === 'OWN_CODE' ? null : k.wrappedKey,
    }] : [])),
    folders: keptFolderKeys(keys, vault.epoch),
    deposit,
  };
}
