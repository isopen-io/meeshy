import type { KernelDepositGrant, KernelDepositPair, KernelDepositSettingReply, KernelDepositStatus, KernelUnconvertedDeposit } from '@meeshy/shared/types/kernel-deposit';
import { isKernelCategory, isKernelFolder, isKernelSeparateFolder, KERNEL_KEPT_FOLDER, type KernelCategory, type KernelFolder, type KernelSeparateFolder } from '@meeshy/shared/types/kernel-kept';

export type { KernelCategory, KernelFolder, KernelSeparateFolder };

/** Ce qui peut avoir son propre code : un dossier de médias, ou un genre gardé à part (#26896). */
export type KernelCodeFolder = KernelCategory | KernelSeparateFolder;

/** L'ordre des dossiers à l'écran, le même que sur les apps. */
export const KERNEL_FOLDER_ORDER: readonly KernelCategory[] = ['IMAGE', 'VIDEO', 'DOCUMENT', 'AUDIO'];

export type KernelCategoryMode = 'INHERITED' | 'OWN_CODE';
export type KernelCodeKind = 'digits' | 'alphanumeric';
export type KernelTarget = 'VAULT' | KernelCodeFolder;

/**
 * Le code du Kernel peut-il remplacer celui de ce dossier (#26902) ? `false` : pas avant qu'il ait été ouvert une fois avec son
 * propre code. `null` : il hérite, ou cette passerelle est plus ancienne et compte encore les codes de dossier.
 */
export type KernelRecoverable = boolean | null;

export type KernelStatus = {
  readonly state: 'NONE' | 'ACTIVE' | 'DESTROYED';
  readonly ready: boolean;
  readonly consecutiveFailures: number;
  readonly lockedUntil: number | null;
  /** La fin d'une pause due à des ouvertures interrompues (#26124), jamais à des codes faux. */
  readonly unlockRetryAt: number | null;
  readonly attemptsBeforeNextConsequence: number;
  readonly nextConsequence: 'pause' | 'destroy';
  readonly nextPauseMs: number;
  readonly nextFailureDestroys: boolean;
  readonly categories: readonly { readonly category: KernelCategory; readonly mode: KernelCategoryMode; readonly itemCount: number; readonly recoverable: KernelRecoverable }[];
  /** Le dossier des éléments gardés (#26055) ; `null` : cette passerelle ne le sert pas. */
  readonly kept: { readonly ready: boolean; readonly itemCount: number } | null;
  /** Cette passerelle garde les messages, les publications et les communautés : elle le dit avant même que le coffre existe. */
  readonly keepsMessages: boolean;
  /** Les genres gardés que cette passerelle sait ranger à part, sous leur propre code (#26896) ; vide : une passerelle plus ancienne. */
  readonly separates: readonly KernelSeparateFolder[];
  /** Les dossiers à part qui existent. */
  readonly apart: readonly { readonly folder: KernelSeparateFolder; readonly mode: KernelCategoryMode; readonly itemCount: number; readonly recoverable: KernelRecoverable }[];
  readonly destroyedAt: number | null;
  readonly destroyedByFailures: boolean;
  /** Absente d'une passerelle plus ancienne ou d'un coffre d'avant #22929 : le pavé garde sa bascule. */
  readonly codeKind: KernelCodeKind | null;
  /** Le coffre servi et son époque ; `null` d'une passerelle plus ancienne. */
  readonly vault: { readonly vaultId: string; readonly epoch: number } | null;
  /** L'ajout sans code (#25160) ; `null` : la passerelle ne l'annonce pas. */
  readonly deposit: KernelDepositStatus | null;
  /** Les courriels d'alerte portent la position (#26500) ; `null` d'une passerelle plus ancienne. */
  readonly alertPosition: boolean | null;
  /** Ce compte peut exporter hors du Kernel (#26949). Tu par une passerelle plus ancienne : non. */
  readonly mayExport: boolean;
};

export type KernelWrappedCategory = { readonly category: KernelCategory; readonly wrappedKey: string };

export type KernelGrant = {
  readonly sessionToken: string;
  readonly expiresAt: number;
  readonly wrappedMasterKey: string | null;
  readonly categories: readonly { readonly category: KernelCategory; readonly mode: KernelCategoryMode; readonly wrappedKey: string | null }[];
  /** La clé du dossier des éléments gardés, s'il existe déjà. */
  readonly keptKey: string | null;
  /** Les clés des dossiers à part ; `null` : à code propre, elle ne sort qu'à SON ouverture. */
  readonly apart: readonly { readonly folder: KernelSeparateFolder; readonly wrappedKey: string | null }[];
  readonly epoch: number | null;
  readonly deposit: KernelDepositGrant | null;
  /** Du dossier que cette ouverture ouvre. */
  readonly recoverable: KernelRecoverable;
  /** La clé du dossier demandé, scellée sous la clé maîtresse : rendue à la seule ouverture du coffre qui la demande. */
  readonly recovery: { readonly folder: KernelCodeFolder; readonly recoveryKey: string } | null;
};

/** L'ouverture d'essai d'un code proposé (#26067) ; les clés sont celles que la passerelle a REÇUES. */
export type KernelCodeTrial = {
  readonly wrappedKey: string;
  readonly loginResponse: string;
  readonly trialToken: string;
  readonly categories: readonly KernelWrappedCategory[];
};

export type KernelCodeProof = { readonly trialToken: string; readonly finishLoginRequest: string };

/** Identique à l'essai et à la fin, sinon la passerelle refuse. */
export type KernelSetupProposal = {
  readonly registrationRecord: string;
  readonly wrappedMasterKey: string;
  readonly categories: readonly KernelWrappedCategory[];
  readonly epoch: number | null;
  readonly codeKind: KernelCodeKind;
};

export type KernelItemRow = {
  readonly id: string;
  readonly clientItemId: string;
  readonly category: KernelFolder;
  readonly partCount: number;
  readonly encryptedManifest: string;
  /** Vide : un ajout sans code qu'aucune ouverture n'a encore remis sous la clé du dossier. */
  readonly wrappedDek: string;
  readonly createdAt: number;
  /** Ajouté sans code. L'AAD le porte : une ligne qui ment sur ce point ne s'ouvre pas. */
  readonly isDeposit: boolean;
  readonly depositSeal: string | null;
  readonly depositKeyId: string | null;
  /** Un appareil l'a déjà dit illisible. */
  readonly unreadable: boolean;
};

export type KernelAttemptRow = {
  /** Le type que la passerelle a écrit ; vide si elle ne le dit pas. */
  readonly kind: string;
  readonly succeeded: boolean;
  readonly at: number;
  readonly device: string | null;
  readonly location: string | null;
  readonly ip: string | null;
};

type Fields = Readonly<Record<string, unknown>>;

/** Une réponse que ce client ne sait pas lire : jamais citée, elle porte des clés scellées. */
export class KernelUnreadable extends Error {
  constructor() {
    super('kernel reply unreadable');
  }
}

const unreadable = (): never => {
  throw new KernelUnreadable();
};

export const fieldsOf = (value: unknown): Fields => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : unreadable());
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : unreadable());
export const textOf = (value: unknown): string => (typeof value === 'string' && value !== '' ? value : unreadable());
const optionalText = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
export const countOf = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);

/** Une date ISO servie, en millisecondes ; illisible ou absente : `null`. */
export const dateOf = (value: unknown): number | null => {
  const at = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isNaN(at) ? null : at;
};

/** `null` : la réponse ne le dit pas. */
export const decodeHasPassword = (me: unknown): boolean | null => {
  const { hasPassword } = fieldsOf(fieldsOf(fieldsOf(me).user).security);
  return typeof hasPassword === 'boolean' ? hasPassword : null;
};

const recoverableOf = (value: unknown): KernelRecoverable => (typeof value === 'boolean' ? value : null);
const modeOf = (value: unknown): KernelCategoryMode => (value === 'OWN_CODE' ? 'OWN_CODE' : 'INHERITED');
const kindOf = (value: unknown): KernelCodeKind | null => (value === 'digits' || value === 'alphanumeric' ? value : null);
const categoryOf = (value: unknown): KernelCategory => (isKernelCategory(value) ? value : unreadable());
const folderOf = (value: unknown): KernelFolder => (isKernelFolder(value) ? value : unreadable());
/** Un dossier d'une version plus récente ne rend pas la réponse illisible. */
const knownRows = (value: unknown): readonly Fields[] => (Array.isArray(value) ? value.map(fieldsOf).filter((row) => isKernelCategory(row.category)) : []);

const epochOf = (value: unknown): number | null => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 ? value : null);

const servedVaultOf = (s: Fields): KernelStatus['vault'] => {
  const epoch = epochOf(s.epoch);
  return typeof s.vaultId === 'string' && epoch !== null ? { vaultId: s.vaultId, epoch } : null;
};

const knownFolders = (value: unknown): readonly Fields[] => (Array.isArray(value) ? value.map(fieldsOf).filter((row) => isKernelFolder(row.folder)) : []);
const separateRows = (value: unknown): readonly (Fields & { readonly folder: KernelSeparateFolder })[] => knownFolders(value).flatMap((row) => (isKernelSeparateFolder(row.folder) ? [{ ...row, folder: row.folder }] : []));
const keptFolderOf = (value: unknown): Fields | null => knownFolders(value).find((row) => row.folder === KERNEL_KEPT_FOLDER) ?? null;

const depositPairOf = (row: Fields): KernelDepositPair => ({ folder: folderOf(row.folder), keyId: textOf(row.keyId), publicKey: textOf(row.publicKey), sealedPrivateKey: textOf(row.sealedPrivateKey) });

export const decodeDepositPair = (value: unknown): KernelDepositPair => depositPairOf(fieldsOf(value));

/** Un réglage qu'on ne sait pas lire exige le code. */
export const decodeDepositSetting = (value: unknown): KernelDepositSettingReply => {
  const s = fieldsOf(value);
  return { requiresCode: s.requiresCode !== false, settingSeal: optionalText(s.settingSeal), settingVersion: countOf(s.settingVersion) };
};

/** Un bloc `deposit` illisible vaut un bloc absent : il ne fait jamais échouer un état ni une ouverture. */
const whenReadable = <T>(value: unknown, read: (fields: Fields) => T): T | null => {
  if (value === undefined || value === null) return null;
  try {
    return read(fieldsOf(value));
  } catch {
    return null;
  }
};

const depositStatusOf = (value: unknown): KernelDepositStatus | null =>
  whenReadable(value, (d) => ({
    available: d.available === true,
    requiresCode: d.requiresCode !== false,
    settingVersion: countOf(d.settingVersion),
    unconverted: countOf(d.unconverted),
    folders: knownFolders(d.folders).map((row) => ({ folder: folderOf(row.folder), keyId: textOf(row.keyId) })),
  }));

const depositGrantOf = (value: unknown): KernelDepositGrant | null =>
  whenReadable(value, (d) => ({ ...decodeDepositSetting(d), vaultId: textOf(d.vaultId), epoch: epochOf(d.epoch) ?? unreadable(), keys: knownFolders(d.keys).map(depositPairOf) }));

export const decodeUnconverted = (value: unknown): readonly KernelUnconvertedDeposit[] =>
  listOf(value).map((entry) => {
    const row = fieldsOf(entry);
    return { id: textOf(row.id), folder: textOf(row.folder) as KernelFolder, clientItemId: textOf(row.clientItemId), depositSeal: textOf(row.depositSeal), depositKeyId: textOf(row.depositKeyId), unreadable: row.unreadable === true };
  });

export function decodeStatus(value: unknown): KernelStatus {
  const s = fieldsOf(value);
  const kept = keptFolderOf(s.folders);
  const state = s.state === 'NONE' || s.state === 'ACTIVE' || s.state === 'DESTROYED' ? s.state : unreadable();
  return {
    state,
    ready: s.ready === true,
    consecutiveFailures: countOf(s.consecutiveFailures),
    lockedUntil: dateOf(s.lockedUntil),
    unlockRetryAt: dateOf(s.unlockRetryAt),
    attemptsBeforeNextConsequence: countOf(s.attemptsBeforeNextConsequence),
    nextConsequence: s.nextConsequence === 'destroy' ? 'destroy' : 'pause',
    nextPauseMs: countOf(s.nextPauseMs),
    nextFailureDestroys: s.nextFailureDestroys === true,
    categories: knownRows(s.categories).map((row) => ({ category: categoryOf(row.category), mode: modeOf(row.mode), itemCount: countOf(row.itemCount), recoverable: recoverableOf(row.recoverable) })),
    kept: kept === null ? null : { ready: kept.ready === true, itemCount: countOf(kept.itemCount) },
    keepsMessages: Array.isArray(s.supportedFolders) && s.supportedFolders.includes(KERNEL_KEPT_FOLDER),
    separates: Array.isArray(s.supportedFolders) ? s.supportedFolders.filter(isKernelSeparateFolder) : [],
    apart: separateRows(s.folders).map((row) => ({ folder: row.folder, mode: modeOf(row.mode), itemCount: countOf(row.itemCount), recoverable: recoverableOf(row.recoverable) })),
    destroyedAt: dateOf(s.destroyedAt),
    destroyedByFailures: s.reason === 'FAILURES',
    codeKind: kindOf(s.codeKind),
    vault: servedVaultOf(s),
    deposit: depositStatusOf(s.deposit),
    alertPosition: typeof s.alertPosition === 'boolean' ? s.alertPosition : null,
    mayExport: s.mayExport === true,
  };
}

const isCodeFolder = (value: unknown): value is KernelCodeFolder => isKernelCategory(value) || isKernelSeparateFolder(value);

const recoveryOf = (value: unknown): KernelGrant['recovery'] =>
  whenReadable(value, (r) => ({ folder: isCodeFolder(r.folder) ? r.folder : unreadable(), recoveryKey: textOf(r.recoveryKey) }));

export function decodeGrant(value: unknown): KernelGrant {
  const g = fieldsOf(value);
  return {
    sessionToken: textOf(g.sessionToken),
    expiresAt: dateOf(g.expiresAt) ?? unreadable(),
    wrappedMasterKey: optionalText(g.wrappedMasterKey),
    categories: knownRows(g.categories).map((row) => ({ category: categoryOf(row.category), mode: modeOf(row.mode), wrappedKey: optionalText(row.wrappedKey) })),
    keptKey: optionalText(keptFolderOf(g.folders)?.wrappedKey),
    apart: separateRows(g.folders).map((row) => ({ folder: row.folder, wrappedKey: optionalText(row.wrappedKey) })),
    epoch: epochOf(g.epoch),
    deposit: depositGrantOf(g.deposit),
    recoverable: recoverableOf([...knownRows(g.categories), ...separateRows(g.folders)].find((row) => row.category === g.target || row.folder === g.target)?.recoverable),
    recovery: recoveryOf(g.recovery),
  };
}

export function decodeTrial(value: unknown): KernelCodeTrial {
  const t = fieldsOf(value);
  return {
    wrappedKey: textOf(t.wrappedKey),
    loginResponse: typeof t.loginResponse === 'string' ? t.loginResponse : '',
    trialToken: textOf(t.trialToken),
    categories: knownRows(t.categories).map((row) => ({ category: categoryOf(row.category), wrappedKey: textOf(row.wrappedKey) })),
  };
}

export const decodeItems = (value: unknown): readonly KernelItemRow[] =>
  listOf(value).map((entry) => {
    const row = fieldsOf(entry);
    return {
      id: textOf(row.id),
      clientItemId: textOf(row.clientItemId),
      category: folderOf(row.category),
      partCount: countOf(row.partCount),
      encryptedManifest: textOf(row.encryptedManifest),
      wrappedDek: optionalText(row.wrappedDek) ?? '',
      createdAt: dateOf(row.createdAt) ?? 0,
      isDeposit: row.origin === 'deposit',
      depositSeal: optionalText(row.depositSeal),
      depositKeyId: optionalText(row.depositKeyId),
      unreadable: row.unreadable === true,
    };
  });

export const decodeAttempts = (value: unknown): readonly KernelAttemptRow[] =>
  listOf(value).map((entry) => {
    const row = fieldsOf(entry);
    return {
      kind: optionalText(row.kind) ?? '',
      succeeded: row.success === true,
      at: dateOf(row.at) ?? 0,
      device: optionalText(row.device),
      location: optionalText(row.location),
      ip: optionalText(row.ip),
    };
  });
