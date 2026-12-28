import { KERNEL_FOLDERS } from '@meeshy/shared/types/kernel-kept';

import { decodeBase64Url, type Bytes } from './bytes';
import { depositKeyIdOf, sealDek, type KernelDepositSeal } from './kernel-deposit-crypto';
import type { KernelDepositBox } from './kernel-deposit-box';
import { isSameVault, type KernelDepositPin } from './kernel-deposit-pin';
import type { KernelDepositProvenance } from './kernel-deposit-provenance';
import type { KernelFolder, KernelStatus } from './kernel-wire';

/** Pourquoi le code est demandé. `status-unknown` est la seule raison qu'une lecture puisse lever. */
export type KernelDepositReason = 'started-with-code' | 'code-required' | 'never-opened-here' | 'status-unknown' | 'vault-not-ready' | 'unavailable' | 'not-the-pinned-one';

export type KernelDepositDecision = { readonly kind: 'deposit'; readonly pin: KernelDepositPin } | { readonly kind: 'code'; readonly reason: KernelDepositReason };

export type KernelKeyIds = Readonly<Partial<Record<KernelFolder, string>>>;

/** Les empreintes des clés épinglées, RECALCULÉES ici : celles que le statut sert ne font que s'y comparer. */
export async function pinnedKeyIds(pin: KernelDepositPin): Promise<KernelKeyIds> {
  const rows = await Promise.all(
    KERNEL_FOLDERS.map(async (folder) => {
      const publicKey = decodeBase64Url(pin.keys[folder] ?? '');
      return publicKey === null || publicKey.length === 0 ? [] : [[folder, await depositKeyIdOf(publicKey)] as const];
    }),
  );
  return Object.fromEntries(rows.flat());
}

export type KernelDepositFacts = {
  readonly folders: readonly KernelFolder[];
  readonly started: readonly KernelDepositProvenance[];
  readonly status: KernelStatus | null;
  readonly pin: KernelDepositPin | null;
  readonly keyIds: KernelKeyIds;
  readonly now: number;
};

/** Ce lot s'ajoute-t-il sans code (conception § 9.1) ? Une règle pure : la même réponse pour les mêmes faits. */
export function decideDeposit({ folders, started, status, pin, keyIds, now }: KernelDepositFacts): KernelDepositDecision {
  const code = (reason: KernelDepositReason): KernelDepositDecision => ({ kind: 'code', reason });
  if (started.some(({ kind }) => kind === 'session')) return code('started-with-code');
  if (pin?.setting?.requiresCode === true) return code('code-required');
  if (pin === null || folders.length === 0 || !folders.every((folder) => pin.keys[folder] !== undefined)) return code('never-opened-here');
  if (status === null) return code('status-unknown');
  if (status.state !== 'ACTIVE' || !status.ready || (status.lockedUntil ?? 0) > now) return code('vault-not-ready');
  const { deposit } = status;
  if (deposit === null || !deposit.available) return code('unavailable');
  if (deposit.requiresCode) return code('code-required');
  const isPinned = (folder: KernelFolder): boolean => keyIds[folder] !== undefined && keyIds[folder] === deposit.folders.find((row) => row.folder === folder)?.keyId;
  return isSameVault(pin.vault, status.vault) && folders.every(isPinned) ? { kind: 'deposit', pin } : code('not-the-pinned-one');
}

/** Le sceau d'un élément pour la clé ÉPINGLÉE de son dossier : le même à chaque essai, que la passerelle y reconnaisse le sien. */
export async function sealUnder(box: KernelDepositBox, pin: KernelDepositPin, item: { readonly dek: Bytes; readonly folder: KernelFolder; readonly clientItemId: string; readonly known: KernelDepositProvenance }): Promise<KernelDepositSeal> {
  const { dek, folder, clientItemId, known } = item;
  const publicKey = pin.keys[folder];
  if (pin.vault === null || publicKey === undefined) throw new Error('kernel deposit: folder not pinned');
  if (known.kind === 'deposit' && known.seal.folder === folder && isSameVault(pin.vault, known.seal) && known.seal.keyId === (await pinnedKeyIds(pin))[folder]) return known.seal;
  return sealDek(box, dek, { vault: pin.vault, folder, publicKey, clientItemId });
}
