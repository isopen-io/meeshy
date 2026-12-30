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
  /** On le cherche parmi ce qui est déjà là. */
  readonly seeks: () => void;
  /** Cherché, et pas encore envoyé : il y est peut-être déjà, ou on vient de l'y trouver. */
  readonly isSought: () => boolean;
  /** Sa ligne attend ses octets sur la passerelle. */
  readonly begins: (itemId: string) => void;
  /** Cette ligne ; `null` dès que sa validation a pu partir : elle ne se retire plus sans le demander. */
  readonly begunItemId: () => string | null;
  /** Sa ligne a quitté la passerelle : l'essai suivant promet la sienne. */
  readonly restarts: () => void;
  /** `false` : l'élément a commencé avec le code, il ne se dépose plus. */
  readonly startsWithDeposit: (seal: KernelDepositSeal, contentDigest?: string | null) => boolean;
  /** Sa validation part, avec ou sans le code. `sealed` : l'empreinte de ce qui fut scellé, quand on l'a. */
  readonly validates: (sent?: { readonly itemId: string; readonly sealed?: string }) => void;
  /** Ce qui vient d'être scellé est ce que sa ligne promet ; sans promesse, rien ne le dément. */
  readonly keepsPromise: (sealed: string) => boolean;
  /** Ce contenu est celui que sa ligne tient. Dans le doute, non. */
  readonly holds: (contentDigest: string | null) => boolean;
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
  let isSought = false;
  let begun: string | null = null;
  return {
    current: () => current,
    startsWithCode: (contentDigest = null) => {
      current = { kind: 'session' };
      isSought = false;
      promised ??= contentDigest;
      return promised;
    },
    seeks: () => {
      isSought = true;
    },
    isSought: () => isSought,
    begins: (id) => {
      begun = id;
    },
    begunItemId: () => begun,
    restarts: () => {
      promised = null;
      begun = null;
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
      begun = null;
      itemId = sent?.itemId ?? itemId;
      promised = sent?.sealed ?? promised;
    },
    keepsPromise: (sealed) => promised === null || sealed === promised,
    holds: (contentDigest) => contentDigest !== null && contentDigest === promised,
    mayBeKept: () => mayBeKept,
    settles: () => {
      isUnconfirmed = false;
    },
    isUnconfirmed: () => isUnconfirmed,
    unconfirmedItemId: () => (isUnconfirmed ? itemId : null),
  };
}
