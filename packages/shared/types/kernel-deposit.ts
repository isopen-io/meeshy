/**
 * AJOUTER AU KERNEL SANS CODE (#25158) — le contrat des trois plateformes.
 *
 * Un dépôt scelle la DEK d'un élément par HPKE (RFC 9180, mode base,
 * X25519-HKDF-SHA256 / HKDF-SHA256 / AES-256-GCM) pour la clé publique du
 * dossier. La clé privée est scellée sous la clé du dossier : lire demande
 * toujours le code. Aucun scellement ne se fait ici : ce module fixe les
 * octets, les corps de route et les bornes.
 *
 * Tout voyage en base64url sans remplissage. Miroirs : Swift et Kotlin
 * rejouent `fixtures/kernel-deposit.vectors.json`.
 *
 * @see docs/superpowers/specs/2026-12-24-kernel-depot-sans-code-design.md
 */
import * as z from 'zod/mini';

import { KERNEL_FOLDERS, KERNEL_LIMITS, isKernelFolder, type KernelFolder } from './kernel-kept.js';

// ── Scellements ────────────────────────────────────────────────────────

/** `info` HPKE du scellement d'une DEK déposée. */
export const KERNEL_DEPOSIT_INFO = 'meeshy-kernel/deposit-dek/v1';
/** AAD du réglage scellé sous MK ; ce qui varie est dans le clair. */
export const KERNEL_DEPOSIT_SETTING_AAD = 'deposit-setting:v1';

export type KernelDepositMode = 'ALLOWED' | 'CODE_REQUIRED';

const VAULT_ID = /^[a-f0-9]{24}$/;
const CLIENT_ITEM_ID = /^[A-Za-z0-9_-]{1,128}$/;
const sealedText = (length: number) => new RegExp(`^[A-Za-z0-9_-]{${length}}$`);

/** SHA-256 de la clé publique sérialisée (33 octets). */
const KEY_ID = sealedText(43);
/** 0x05 ‖ X25519 : 33 octets. */
const PUBLIC_KEY = sealedText(44);
/** Nonce 12 ‖ 32 octets chiffrés ‖ étiquette 16. */
const SEALED_KEY = sealedText(80);
/** 0x01 ‖ `enc` 32 ‖ 32 octets chiffrés ‖ étiquette 16. */
const DEPOSIT_SEAL = sealedText(108);

/** Le coffre et l'époque viennent TOUJOURS du bloc `deposit` du grant, ou de l'épingle ; jamais d'une valeur par défaut. */
export type KernelDepositKeyScope = {
  readonly vaultId: string;
  readonly epoch: number;
  readonly folder: KernelFolder;
  readonly keyId: string;
};
export type KernelDepositItemScope = KernelDepositKeyScope & { readonly clientItemId: string };
export type KernelDepositSettingValue = {
  readonly vaultId: string;
  readonly epoch: number;
  readonly version: number;
  readonly mode: KernelDepositMode;
};

const isPositiveInteger = (value: number): boolean => Number.isSafeInteger(value) && value >= 1;

/** Un champ hors format lève : une AAD fausse scellerait un élément que personne ne rouvrirait. */
const required = (field: string, valid: boolean): void => {
  if (!valid) throw new TypeError(`kernel deposit: malformed ${field}`);
};

const requireVault = ({ vaultId, epoch }: { readonly vaultId: string; readonly epoch: number }): void => {
  required('vaultId', VAULT_ID.test(vaultId));
  required('epoch', isPositiveInteger(epoch));
};

const requireKeyScope = (scope: KernelDepositKeyScope): void => {
  requireVault(scope);
  required('folder', isKernelFolder(scope.folder));
  required('keyId', KEY_ID.test(scope.keyId));
};

/** L'AAD de la clé privée de dépôt, scellée sous la clé du dossier. */
export function kernelDepositSecretKeyAad(scope: KernelDepositKeyScope): string {
  requireKeyScope(scope);
  return `deposit-sk:v1|${scope.vaultId}|${scope.epoch}|${scope.folder}|${scope.keyId}`;
}

/** L'`associatedData` HPKE d'une DEK déposée. */
export function kernelDepositSealAad(scope: KernelDepositItemScope): string {
  requireKeyScope(scope);
  required('clientItemId', CLIENT_ITEM_ID.test(scope.clientItemId));
  return `deposit-dek:v1|${scope.vaultId}|${scope.epoch}|${scope.folder}|${scope.clientItemId}|${scope.keyId}`;
}

/** L'AAD d'une DEK convertie sous la clé du dossier. Distincte de `dek:` : un dépôt ne passe pas pour un ajout fait avec le code. */
export function kernelConvertedWrapAad(clientItemId: string): string {
  required('clientItemId', CLIENT_ITEM_ID.test(clientItemId));
  return `dek-deposited:${clientItemId}:v1`;
}

/** Le CLAIR du réglage, scellé sous MK avec `KERNEL_DEPOSIT_SETTING_AAD`. */
export function kernelDepositSettingText(setting: KernelDepositSettingValue): string {
  requireVault(setting);
  required('version', isPositiveInteger(setting.version));
  required('mode', setting.mode === 'ALLOWED' || setting.mode === 'CODE_REQUIRED');
  return `deposit-setting:v1|${setting.vaultId}|${setting.epoch}|${setting.version}|${setting.mode}`;
}

// ── En-têtes, états, refus ─────────────────────────────────────────────

/** `1` : ce client sait lire une ligne `DEPOSITED`. Sans lui, la passerelle ne lui en sert aucune. */
export const KERNEL_DEPOSITS_CAPABILITY_HEADER = 'X-Kernel-Deposits';
/** Le jeton d'UN dépôt en cours : il écrit ses parts, le valide ou l'abandonne, et rien d'autre. */
export const KERNEL_DEPOSIT_TOKEN_HEADER = 'X-Kernel-Deposit';

/** `DEPOSITED` ne devient jamais `COMMITTED` : c'est ce qui porte « Ajouté sans code ». */
export type KernelItemState = 'PENDING' | 'COMMITTED' | 'DEPOSITED';

/** Tout refus d'une route de dépôt mène l'appareil au parcours du code. */
export const KERNEL_DEPOSIT_ERROR_CODES = {
  codeRequired: 'KERNEL_DEPOSIT_CODE_REQUIRED',
  tokenInvalid: 'KERNEL_DEPOSIT_TOKEN_INVALID',
  keyMismatch: 'KERNEL_DEPOSIT_KEY_MISMATCH',
  notReady: 'KERNEL_DEPOSIT_NOT_READY',
  inProgress: 'KERNEL_DEPOSIT_IN_PROGRESS',
  settingConflict: 'KERNEL_DEPOSIT_SETTING_CONFLICT',
  inboxFull: 'KERNEL_DEPOSIT_INBOX_FULL',
  budgetExceeded: 'KERNEL_DEPOSIT_BUDGET_EXCEEDED',
} as const;

// ── Plafonds ───────────────────────────────────────────────────────────

export const KERNEL_DEPOSIT_LIMITS = {
  /** Jetons émis par compte : création, reprise au même sceau, remplacement. Au-dessus d'un partage de 100 fichiers. */
  tokensPerHour: 300,
  tokensPerDay: 1_000,
  /** Repoussée à chaque part acceptée. */
  tokenTtlMs: 15 * 60 * 1000,
  /** Dépôts en cours en même temps, par coffre. */
  pendingPerVault: 20,
  /** Dépôts qu'aucune ouverture n'a encore vus, par coffre. */
  inboxItems: 200,
  inboxBytes: 4 * 1024 ** 3,
  /** Écritures de paire par compte. */
  keyWritesPerHour: 30,
  /** Éléments par appel de conversion, de relevé ou de retrait groupé. */
  batch: 100,
} as const;

// ── Corps des routes ───────────────────────────────────────────────────

const matching = (pattern: RegExp) => z.string().check(z.regex(pattern));
const folder = z.enum(KERNEL_FOLDERS);
const itemId = matching(VAULT_ID);
/** `Int` de Prisma : 32 bits signés. */
const positiveInt32 = z.int().check(z.minimum(1), z.maximum(2_147_483_647));

/** A. `POST /me/kernel/deposit-keys` */
export const kernelDepositKeyBody = z.object({
  folder,
  publicKey: matching(PUBLIC_KEY),
  sealedPrivateKey: matching(SEALED_KEY),
});
export type KernelDepositKeyBody = z.infer<typeof kernelDepositKeyBody>;

/** B. `PUT /me/kernel/deposit-setting`. Une `origin` mal formée s'ignore, comme sur les autres routes du Kernel. */
export const kernelDepositSettingBody = z.object({
  requiresCode: z.boolean(),
  settingSeal: matching(/^[A-Za-z0-9_-]{1,256}$/),
  version: positiveInt32,
  origin: z.optional(z.string()),
});
export type KernelDepositSettingBody = z.infer<typeof kernelDepositSettingBody>;

/** C. `POST /me/kernel/deposits` */
export const kernelDepositCreateBody = z.object({
  clientItemId: matching(CLIENT_ITEM_ID),
  folder,
  epoch: positiveInt32,
  keyId: matching(KEY_ID),
  depositSeal: matching(DEPOSIT_SEAL),
  encryptedManifest: matching(/^[A-Za-z0-9_-]+$/).check(z.maxLength(KERNEL_LIMITS.maxSealedManifestBytes)),
  cipherSize: z.int().check(z.minimum(28)),
  partCount: z.int().check(z.minimum(1), z.maximum(KERNEL_LIMITS.maxPlainSize / KERNEL_LIMITS.plainPartBytes)),
});
export type KernelDepositCreateBody = z.infer<typeof kernelDepositCreateBody>;

const batchOfIds = z.array(itemId).check(z.maxLength(KERNEL_DEPOSIT_LIMITS.batch));

/** G. `POST /me/kernel/deposits/convert` */
export const kernelDepositConvertBody = z.object({
  items: z.array(z.object({ id: itemId, wrappedDek: matching(SEALED_KEY) })).check(z.maxLength(KERNEL_DEPOSIT_LIMITS.batch)),
  unreadable: batchOfIds,
});
export type KernelDepositConvertBody = z.infer<typeof kernelDepositConvertBody>;

/** I. `POST /me/kernel/deposits/discard` */
export const kernelDepositDiscardBody = z.object({ ids: batchOfIds });
export type KernelDepositDiscardBody = z.infer<typeof kernelDepositDiscardBody>;

// ── Réponses ───────────────────────────────────────────────────────────

export type KernelDepositPair = {
  readonly folder: KernelFolder;
  readonly keyId: string;
  readonly publicKey: string;
  readonly sealedPrivateKey: string;
};

/** A. La paire que la BASE porte ; `created` : c'est celle du corps. */
export type KernelDepositKeyReply = KernelDepositPair & { readonly created: boolean };

/** B, et le corps d'un `409 KERNEL_DEPOSIT_SETTING_CONFLICT`. */
export type KernelDepositSettingReply = {
  readonly requiresCode: boolean;
  readonly settingSeal: string | null;
  readonly settingVersion: number;
};

/** C. Sans jeton : déjà gardé, rien à envoyer. */
export type KernelDepositCreateReply = {
  readonly id: string;
  readonly state: KernelItemState;
  readonly partCount: number;
  readonly depositToken?: string;
  readonly depositExpiresAt?: string;
};

/** G. `already` : converti par un autre appareil ; les deux valent. */
export type KernelDepositConvertReply = { readonly converted: readonly string[]; readonly already: readonly string[] };

/** H. */
export type KernelUnconvertedDeposit = {
  readonly id: string;
  readonly folder: KernelFolder;
  readonly clientItemId: string;
  readonly depositSeal: string;
  readonly depositKeyId: string;
  readonly unreadable: boolean;
};

/** I. */
export type KernelDepositDiscardReply = { readonly discarded: readonly string[] };

/** `deposit` de `GET /me/kernel` ; absent : passerelle ancienne. Ne sert que des empreintes, jamais une clé. */
export type KernelDepositStatus = {
  readonly available: boolean;
  readonly requiresCode: boolean;
  readonly settingVersion: number;
  readonly unconverted: number;
  readonly folders: readonly { readonly folder: KernelFolder; readonly keyId: string }[];
};

/** `deposit` d'un grant : l'unique source du coffre et de l'époque des AAD pendant une ouverture. */
export type KernelDepositGrant = KernelDepositSettingReply & {
  readonly vaultId: string;
  readonly epoch: number;
  readonly keys: readonly KernelDepositPair[];
};
