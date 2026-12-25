import {
  KERNEL_DEPOSIT_INFO,
  KERNEL_DEPOSIT_SETTING_AAD,
  kernelConvertedWrapAad,
  kernelDepositSealAad,
  kernelDepositSecretKeyAad,
  kernelDepositSettingText,
  type KernelDepositGrant,
  type KernelDepositPair,
  type KernelDepositSettingValue,
} from '@meeshy/shared/types/kernel-deposit';

import { bytesOf, decodeBase64Url, encodeBase64Url, sameBytes, utf8, type Bytes } from './bytes';
import { withKey } from './kernel-code-door';
import { KernelCryptoError, openKey, openText, sealKey, sealText } from './kernel-crypto';
import type { KernelDepositBox } from './kernel-deposit-box';
import type { KernelCategory } from './kernel-wire';

/**
 * Les octets de l'ajout sans code (#25160), miroir de `KernelCrypto+Deposit` d'iOS. Les AAD sont celles de
 * `@meeshy/shared/types/kernel-deposit` ; vecteurs communs : `packages/shared/fixtures/kernel-deposit.vectors.json`.
 */
export type KernelDepositVault = { readonly vaultId: string; readonly epoch: number };

/** Une clé de dépôt PROUVÉE : seul qui connaît le code a pu sceller sa clé privée sous la clé du dossier. */
export type KernelProvenDepositKey = {
  readonly vault: KernelDepositVault;
  readonly folder: KernelCategory;
  readonly keyId: string;
  /** Recalculée ici, jamais telle que servie. */
  readonly publicKey: string;
  readonly privateKey: Bytes;
};

/** Une DEK scellée pour la clé publique d'un dossier, et le coffre pour qui elle l'est. */
export type KernelDepositSeal = KernelDepositVault & { readonly folder: KernelCategory; readonly keyId: string; readonly value: string };

export type KernelFolderPair = KernelDepositPair & { readonly folder: KernelCategory };

const INFO = utf8(KERNEL_DEPOSIT_INFO);
const VAULT_ID = /^[a-f0-9]{24}$/;

const decoded = (text: string): Bytes => {
  const bytes = decodeBase64Url(text);
  if (bytes === null || bytes.length === 0) throw new KernelCryptoError('malformed');
  return bytes;
};

export const depositKeyIdOf = async (publicKey: Bytes): Promise<string> => encodeBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', publicKey)));

/** Le coffre d'une ouverture, l'unique source des AAD ; `null` si elle n'en dit rien ou se contredit. */
export function depositVaultOf({ epoch, deposit }: { readonly epoch: number | null; readonly deposit: KernelDepositGrant | null }): KernelDepositVault | null {
  if (deposit === null || deposit.epoch !== epoch || !Number.isSafeInteger(epoch) || epoch < 1 || !VAULT_ID.test(deposit.vaultId)) return null;
  return { vaultId: deposit.vaultId, epoch };
}

/** Ouvre la clé privée sous la clé du dossier, en recalcule la publique, et la compare à celle qui est servie. Lève sinon. */
export async function proveDepositPair(box: KernelDepositBox, pair: KernelFolderPair, vault: KernelDepositVault, folderKey: Bytes): Promise<KernelProvenDepositKey> {
  const { folder, keyId } = pair;
  const served = decoded(pair.publicKey);
  return withKey(await openKey(pair.sealedPrivateKey, folderKey, kernelDepositSecretKeyAad({ ...vault, folder, keyId })), async (secret) => {
    const own = box.publicKeyOf(secret);
    if (!sameBytes(own, served) || (await depositKeyIdOf(own)) !== keyId) throw new KernelCryptoError('authentication');
    return { vault, folder, keyId, publicKey: encodeBase64Url(own), privateKey: bytesOf(secret) };
  });
}

/** Une paire neuve, qui a déjà passé la preuve : une paire qui la raterait ne part jamais. */
export async function generateDepositPair(box: KernelDepositBox, folder: KernelCategory, vault: KernelDepositVault, folderKey: Bytes): Promise<{ readonly pair: KernelFolderPair; readonly key: KernelProvenDepositKey }> {
  const fresh = box.generateKeyPair();
  const keyId = await depositKeyIdOf(fresh.publicKey);
  const pair = {
    folder,
    keyId,
    publicKey: encodeBase64Url(fresh.publicKey),
    sealedPrivateKey: await withKey(fresh.privateKey, (secret) => sealKey(secret, folderKey, kernelDepositSecretKeyAad({ ...vault, folder, keyId }))),
  };
  return { pair, key: await proveDepositPair(box, pair, vault, folderKey) };
}

/** Scelle pour la clé ÉPINGLÉE d'un dossier. */
export async function sealDek(
  box: KernelDepositBox,
  dek: Bytes,
  { vault, folder, publicKey, clientItemId }: { readonly vault: KernelDepositVault; readonly folder: KernelCategory; readonly publicKey: string; readonly clientItemId: string },
): Promise<KernelDepositSeal> {
  const key = decoded(publicKey);
  const keyId = await depositKeyIdOf(key);
  const aad = kernelDepositSealAad({ ...vault, folder, clientItemId, keyId });
  return { ...vault, folder, keyId, value: encodeBase64Url(box.seal(key, INFO, utf8(aad), dek)) };
}

/** La DEK d'un ajout scellé pour CETTE clé. */
export async function openSealedDek(box: KernelDepositBox, key: KernelProvenDepositKey, row: { readonly sealed: string; readonly keyId: string; readonly clientItemId: string }): Promise<Bytes> {
  if (row.keyId !== key.keyId) throw new KernelCryptoError('authentication');
  const aad = kernelDepositSealAad({ ...key.vault, folder: key.folder, clientItemId: row.clientItemId, keyId: key.keyId });
  const dek = box.open(key.privateKey, INFO, utf8(aad), decoded(row.sealed));
  if (dek.length !== 32) throw new KernelCryptoError('malformed');
  return dek;
}

export const sealConvertedKey = async (dek: Bytes, folderKey: Bytes, clientItemId: string): Promise<string> => sealKey(dek, folderKey, kernelConvertedWrapAad(clientItemId));
export const openConvertedKey = async (wrapped: string, folderKey: Bytes, clientItemId: string): Promise<Bytes> => openKey(wrapped, folderKey, kernelConvertedWrapAad(clientItemId));

export const sealDepositSetting = async (setting: KernelDepositSettingValue, masterKey: Bytes): Promise<string> => sealText(utf8(kernelDepositSettingText(setting)), masterKey, KERNEL_DEPOSIT_SETTING_AAD);

export async function openDepositSetting(sealed: string, masterKey: Bytes): Promise<KernelDepositSettingValue> {
  const text = new TextDecoder().decode(await openText(sealed, masterKey, KERNEL_DEPOSIT_SETTING_AAD));
  const [, vaultId = '', epoch, version, mode] = text.split('|');
  const setting: KernelDepositSettingValue = { vaultId, epoch: Number(epoch), version: Number(version), mode: mode === 'ALLOWED' ? 'ALLOWED' : 'CODE_REQUIRED' };
  if (kernelDepositSettingText(setting) !== text) throw new KernelCryptoError('malformed');
  return setting;
}
