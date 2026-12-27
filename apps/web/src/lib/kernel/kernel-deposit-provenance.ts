import type { KernelDepositSeal } from './kernel-deposit-crypto';

/**
 * Par quel parcours un élément pas encore gardé a commencé. Son identifiant client a laissé une ligne sur la passerelle : le
 * déposer après l'avoir commencé avec le code le laisserait illisible.
 */
export type KernelDepositProvenance = { readonly kind: 'none' } | { readonly kind: 'session' } | { readonly kind: 'deposit'; readonly seal: KernelDepositSeal };

/** La provenance d'UN élément. Elle s'écrit quand le premier appel part, avant sa réponse, et ne revient jamais du code au dépôt. */
export type KernelProvenance = {
  readonly current: () => KernelDepositProvenance;
  /** Rend l'empreinte PROMISE, celle du premier essai : la passerelle garde sa ligne telle quelle, aucun autre contenu ne passe sous elle. */
  readonly startsWithCode: (contentDigest?: string | null) => string | null;
  /** Sa ligne a quitté la passerelle : l'essai suivant promet la sienne. */
  readonly restarts: () => void;
  /** `false` : l'élément a commencé avec le code, il ne se dépose plus. */
  readonly startsWithDeposit: (seal: KernelDepositSeal, contentDigest?: string | null) => boolean;
  /** Sa validation part, avec ou sans le code. `sealed` : l'empreinte de ce qui fut scellé, quand on l'a. */
  readonly validates: (sent?: { readonly itemId: string; readonly sealed?: string }) => void;
  /** Sa validation a pu partir : il est peut-être déjà gardé, et le chercher le trouverait lui-même. */
  readonly mayBeKept: () => boolean;
  /** La passerelle vient de dire où il en est : le doute est levé. */
  readonly settles: () => void;
  /** Sa validation est partie sans qu'on sache sa réponse (#26055). */
  readonly isUnconfirmed: () => boolean;
  /** Cet élément dont on ne sait pas s'il est gardé, tel que la passerelle le nomme (#26565). */
  readonly unconfirmedItemId: () => string | null;
};

export function createKernelProvenance(): KernelProvenance {
  let current: KernelDepositProvenance = { kind: 'none' };
  let promised: string | null = null;
  let mayBeKept = false;
  let isUnconfirmed = false;
  let itemId: string | null = null;
  return {
    current: () => current,
    startsWithCode: (contentDigest = null) => {
      current = { kind: 'session' };
      promised ??= contentDigest;
      return promised;
    },
    restarts: () => {
      promised = null;
    },
    startsWithDeposit: (seal, contentDigest = null) => {
      if (current.kind === 'session') return false;
      current = { kind: 'deposit', seal };
      promised ??= contentDigest;
      return true;
    },
    validates: (sent) => {
      mayBeKept = true;
      isUnconfirmed = true;
      itemId = sent?.itemId ?? itemId;
      promised ??= sent?.sealed ?? null;
    },
    mayBeKept: () => mayBeKept,
    settles: () => {
      isUnconfirmed = false;
    },
    isUnconfirmed: () => isUnconfirmed,
    unconfirmedItemId: () => (isUnconfirmed ? itemId : null),
  };
}
