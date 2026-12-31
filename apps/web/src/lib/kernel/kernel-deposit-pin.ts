import type { KernelDepositSettingReply, KernelDepositSettingValue, KernelDepositStatus } from '@meeshy/shared/types/kernel-deposit';
import { KERNEL_FOLDERS } from '@meeshy/shared/types/kernel-kept';

import type { SafeStorage } from '../storage';

import type { Bytes } from './bytes';
import { openDepositSetting, type KernelDepositVault } from './kernel-deposit-crypto';
import type { KernelFolder, KernelStatus } from './kernel-wire';

/** La mémoire du réglage. `seal` : le dernier sceau vérifié ; `null` si aucun ne l'a été. */
export type KernelDepositMemory = { readonly seal: string | null; readonly requiresCode: boolean; readonly version: number };

/**
 * Ce qu'un navigateur garde de l'ajout sans code, par compte (D-284) : les clés PUBLIQUES prouvées à une ouverture, et sa
 * mémoire du réglage. Rien n'y est secret. Les clés s'effacent avec le coffre qu'elles nomment ; la mémoire du réglage à la
 * déconnexion, ou quand son sceau ne s'ouvre plus.
 */
export type KernelDepositPin = {
  readonly vault: KernelDepositVault | null;
  readonly keys: Readonly<Partial<Record<KernelFolder, string>>>;
  readonly setting: KernelDepositMemory | null;
  /** Les copies à retirer à la prochaine ouverture (#26565) : leur message n'existait plus quand on a su qu'elles étaient gardées. */
  readonly withdrawals: readonly string[];
};

export const EMPTY_PIN: KernelDepositPin = { vault: null, keys: {}, setting: null, withdrawals: [] };

export const isSameVault = (a: KernelDepositVault | null, b: KernelDepositVault | null): boolean => a !== null && b !== null && a.vaultId === b.vaultId && a.epoch === b.epoch;

export const forgettingKeys = (pin: KernelDepositPin): KernelDepositPin => ({ ...pin, vault: null, keys: {} });

/** Une ouverture dit quel coffre elle ouvre : les clés d'un autre s'effacent. */
export const entering = (pin: KernelDepositPin, vault: KernelDepositVault): KernelDepositPin => (isSameVault(pin.vault, vault) ? pin : forgettingKeys(pin));

/** `publicKey` : prouvée ici, jamais telle que servie. Une clé d'un autre coffre efface d'abord toutes les anciennes. */
export function pinning(pin: KernelDepositPin, { vault, folder, publicKey }: { readonly vault: KernelDepositVault; readonly folder: KernelFolder; readonly publicKey: string }): KernelDepositPin {
  const { keys, ...held } = entering(pin, vault);
  return { ...held, vault: { vaultId: vault.vaultId, epoch: vault.epoch }, keys: { ...keys, [folder]: publicKey } };
}

export const forgettingFolder = (pin: KernelDepositPin, folder: KernelFolder): KernelDepositPin => {
  const { [folder]: _, ...keys } = pin.keys;
  return { ...pin, keys };
};

export const owingWithdrawal = (pin: KernelDepositPin, itemId: string): KernelDepositPin => (pin.withdrawals.includes(itemId) ? pin : { ...pin, withdrawals: [...pin.withdrawals, itemId] });
export const withdrew = (pin: KernelDepositPin, gone: readonly string[]): KernelDepositPin => ({ ...pin, withdrawals: pin.withdrawals.filter((itemId) => !gone.includes(itemId)) });

const hardened = (memory: KernelDepositMemory | null): KernelDepositMemory => ({ seal: memory?.seal ?? null, requiresCode: true, version: memory?.version ?? 0 });

/** Durcir ne demande aucune preuve : au pire, on tape le code. Seul un sceau relâche, à une ouverture. */
export const hardening = (pin: KernelDepositPin): KernelDepositPin => ({ ...pin, setting: hardened(pin.setting) });

/** Un état relu : un coffre qui n'est plus celui des clés les efface, « code exigé » se retient. */
export function reading(pin: KernelDepositPin, status: KernelStatus): KernelDepositPin {
  const kept = status.state === 'ACTIVE' && isSameVault(pin.vault, status.vault) ? pin : forgettingKeys(pin);
  return status.deposit?.requiresCode === true ? hardening(kept) : kept;
}

/** Ce qu'une ouverture conclut du réglage. `trustsTheVault` faux : le coffre dont on se souvient est servi sous un autre nom. */
export type KernelDepositVerdict = { readonly memory: KernelDepositMemory | null; readonly trustsTheVault: boolean };

const opened = (seal: string | null, masterKey: Bytes): Promise<KernelDepositSettingValue | null> => (seal === null ? Promise.resolve(null) : openDepositSetting(seal, masterKey).catch(() => null));

/**
 * Le plus strict gagne (conception § 7) : le serveur peut imposer le code sur parole, jamais en dispenser. `memory` se reconnaît à
 * la CLÉ du coffre, son sceau s'ouvrant ou non sous elle, et pas au nom que le serveur lui donne.
 */
export async function settingAtOpening(served: KernelDepositSettingReply, vault: KernelDepositVault, memory: KernelDepositMemory | null, masterKey: Bytes): Promise<KernelDepositVerdict> {
  const known = await opened(memory?.seal ?? null, masterKey);
  // Un sceau qui ne s'ouvre pas est celui d'un autre coffre : on ne s'en souvient plus.
  const kept = memory !== null && memory.seal !== null && known === null ? null : memory;
  const verdict = (settled: KernelDepositMemory | null): KernelDepositVerdict => ({ memory: settled, trustsTheVault: true });
  if (known !== null && !isSameVault(known, vault)) return { memory: hardened(kept), trustsTheVault: false };
  if (served.settingSeal === null) {
    const wasNeverSet = known === null && kept?.requiresCode !== true;
    return verdict(wasNeverSet && !served.requiresCode ? kept : hardened(kept));
  }
  const offered = await opened(served.settingSeal, masterKey);
  if (offered === null || !isSameVault(offered, vault) || offered.version < (known?.version ?? 1)) return verdict(hardened(kept));
  // À version égale, les modes se comparent dans les deux sceaux : un durcissement passager se relâche donc ici.
  const keepsKnown = known?.version === offered.version && known.mode === 'CODE_REQUIRED';
  return verdict({
    seal: keepsKnown ? (kept?.seal ?? null) : served.settingSeal,
    requiresCode: keepsKnown || offered.mode === 'CODE_REQUIRED' || served.requiresCode,
    version: offered.version,
  });
}

const HIGHEST_VERSION = 2_147_483_647;

/** Au-dessus de tout ce que l'appareil connaît. */
export const nextSettingVersion = (memory: KernelDepositMemory | null, status: KernelDepositStatus | null): number => Math.min(Math.max(memory?.version ?? 0, status?.settingVersion ?? 0), HIGHEST_VERSION - 1) + 1;

// Le stockage

/** Effacée à la déconnexion par `purgeAccountLocalData` ; `account` est l'identité de session (`u:<id>`). */
export const kernelDepositPinKey = (account: string): string => `meeshy.kernel-deposit-pin.${account.replace(':', '_')}`;

export type KernelDepositPins = {
  pin(account: string): KernelDepositPin | null;
  /** Lit, change et écrit d'un seul geste. Une écriture refusée efface : rien plutôt qu'une clé qu'on voulait oublier. */
  edit(account: string, change: (pin: KernelDepositPin) => KernelDepositPin): KernelDepositPin;
};

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null;

const vaultOf = (value: unknown): KernelDepositVault | null => (isObject(value) && typeof value.vaultId === 'string' && typeof value.epoch === 'number' ? { vaultId: value.vaultId, epoch: value.epoch } : null);

const memoryOf = (value: unknown): KernelDepositMemory | null =>
  isObject(value) && typeof value.requiresCode === 'boolean' && typeof value.version === 'number' ? { seal: typeof value.seal === 'string' ? value.seal : null, requiresCode: value.requiresCode, version: value.version } : null;

function decoded(text: string | null): KernelDepositPin | null {
  if (text === null) return null;
  try {
    const value: unknown = JSON.parse(text);
    if (!isObject(value) || !isObject(value.keys)) return null;
    const { keys } = value;
    const known = KERNEL_FOLDERS.flatMap((folder) => (typeof keys[folder] === 'string' ? [[folder, keys[folder]] as const] : []));
    const withdrawals = Array.isArray(value.withdrawals) ? value.withdrawals.filter((itemId): itemId is string => typeof itemId === 'string') : [];
    return { vault: vaultOf(value.vault), keys: Object.fromEntries(known), setting: memoryOf(value.setting), withdrawals };
  } catch {
    return null;
  }
}

/** `storage` se redemande à chaque geste : bloqué, il ne rend rien, et le code reste demandé. */
export function createKernelDepositPins(storage: () => SafeStorage): KernelDepositPins {
  const pin = (account: string): KernelDepositPin | null => decoded(storage().getItem(kernelDepositPinKey(account)));
  return {
    pin,
    edit(account, change) {
      const before = pin(account);
      const after = change(before ?? EMPTY_PIN);
      const text = JSON.stringify(after);
      if (text === JSON.stringify(before ?? EMPTY_PIN)) return after;
      const key = kernelDepositPinKey(account);
      try {
        storage().setItem(key, text);
      } catch {
        storage().removeItem(key);
      }
      return after;
    },
  };
}
