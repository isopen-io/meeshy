import { isKernelCategory, type KernelCategory } from '@meeshy/shared/types/kernel-kept';

export type { KernelCategory };

/** L'ordre des dossiers à l'écran, le même que sur les apps. */
export const KERNEL_FOLDER_ORDER: readonly KernelCategory[] = ['IMAGE', 'VIDEO', 'DOCUMENT', 'AUDIO'];

export type KernelCategoryMode = 'INHERITED' | 'OWN_CODE';
export type KernelCodeKind = 'digits' | 'alphanumeric';
export type KernelTarget = 'VAULT' | KernelCategory;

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
  readonly categories: readonly { readonly category: KernelCategory; readonly mode: KernelCategoryMode; readonly itemCount: number }[];
  readonly destroyedAt: number | null;
  readonly destroyedByFailures: boolean;
  /** Absente d'une passerelle plus ancienne ou d'un coffre d'avant #22929 : le pavé garde sa bascule. */
  readonly codeKind: KernelCodeKind | null;
};

export type KernelWrappedCategory = { readonly category: KernelCategory; readonly wrappedKey: string };

export type KernelGrant = {
  readonly sessionToken: string;
  readonly expiresAt: number;
  readonly wrappedMasterKey: string | null;
  readonly categories: readonly { readonly category: KernelCategory; readonly mode: KernelCategoryMode; readonly wrappedKey: string | null }[];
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
  readonly category: KernelCategory;
  readonly encryptedManifest: string;
  readonly wrappedDek: string;
  readonly createdAt: number;
};

export type KernelAttemptRow = {
  readonly outcome: 'success' | 'failure' | 'interrupted';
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

const modeOf = (value: unknown): KernelCategoryMode => (value === 'OWN_CODE' ? 'OWN_CODE' : 'INHERITED');
const kindOf = (value: unknown): KernelCodeKind | null => (value === 'digits' || value === 'alphanumeric' ? value : null);
const categoryOf = (value: unknown): KernelCategory => (isKernelCategory(value) ? value : unreadable());
/** Un dossier d'une version plus récente ne rend pas la réponse illisible. */
const knownRows = (value: unknown): readonly Fields[] => (Array.isArray(value) ? value.map(fieldsOf).filter((row) => isKernelCategory(row.category)) : []);

export function decodeStatus(value: unknown): KernelStatus {
  const s = fieldsOf(value);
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
    categories: knownRows(s.categories).map((row) => ({ category: categoryOf(row.category), mode: modeOf(row.mode), itemCount: countOf(row.itemCount) })),
    destroyedAt: dateOf(s.destroyedAt),
    destroyedByFailures: s.reason === 'FAILURES',
    codeKind: kindOf(s.codeKind),
  };
}

export function decodeGrant(value: unknown): KernelGrant {
  const g = fieldsOf(value);
  return {
    sessionToken: textOf(g.sessionToken),
    expiresAt: dateOf(g.expiresAt) ?? unreadable(),
    wrappedMasterKey: optionalText(g.wrappedMasterKey),
    categories: knownRows(g.categories).map((row) => ({ category: categoryOf(row.category), mode: modeOf(row.mode), wrappedKey: optionalText(row.wrappedKey) })),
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
      category: categoryOf(row.category),
      encryptedManifest: textOf(row.encryptedManifest),
      wrappedDek: optionalText(row.wrappedDek) ?? '',
      createdAt: dateOf(row.createdAt) ?? 0,
    };
  });

export const decodeAttempts = (value: unknown): readonly KernelAttemptRow[] =>
  listOf(value).map((entry) => {
    const row = fieldsOf(entry);
    return {
      outcome: row.kind === 'KERNEL_UNLOCK_INTERRUPTED' ? 'interrupted' : row.success === true ? 'success' : 'failure',
      at: dateOf(row.at) ?? 0,
      device: optionalText(row.device),
      location: optionalText(row.location),
      ip: optionalText(row.ip),
    };
  });
