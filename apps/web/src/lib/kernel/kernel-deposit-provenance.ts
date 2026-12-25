import type { KernelDepositSeal } from './kernel-deposit-crypto';

/**
 * Par quel parcours un élément pas encore gardé a commencé. Son identifiant client a laissé une ligne sur la passerelle : le
 * déposer après l'avoir commencé avec le code le laisserait illisible.
 */
export type KernelDepositProvenance = { readonly kind: 'none' } | { readonly kind: 'session' } | { readonly kind: 'deposit'; readonly seal: KernelDepositSeal };

/** La provenance d'UN élément. Elle s'écrit quand le premier appel part, avant sa réponse, et ne revient jamais du code au dépôt. */
export type KernelProvenance = {
  readonly current: () => KernelDepositProvenance;
  readonly startsWithCode: () => void;
  /** `false` : l'élément a commencé avec le code, il ne se dépose plus. */
  readonly startsWithDeposit: (seal: KernelDepositSeal) => boolean;
};

export function createKernelProvenance(): KernelProvenance {
  let current: KernelDepositProvenance = { kind: 'none' };
  return {
    current: () => current,
    startsWithCode: () => {
      current = { kind: 'session' };
    },
    startsWithDeposit: (seal) => {
      if (current.kind === 'session') return false;
      current = { kind: 'deposit', seal };
      return true;
    },
  };
}
