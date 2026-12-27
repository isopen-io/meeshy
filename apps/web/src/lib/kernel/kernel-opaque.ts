import type { Bytes } from './bytes';

/**
 * Le côté CLIENT d'OPAQUE (RFC 9807) : le code ne quitte jamais cet onglet. Même suite que la passerelle et les apps
 * (Ristretto255, TripleDH/SHA-512, opaque-ke 4.x), même étirement (Argon2id, RFC 9106 § 4, second choix : t=3, 64 Mio,
 * p=4), même identité de serveur. Un seul de ces réglages différent, et un code juste serait compté comme faux.
 */
export const KERNEL_OPAQUE_IDENTIFIERS = { server: 'meeshy-kernel' } as const;
export const KERNEL_OPAQUE_STRETCHING = 'memory-constrained' as const;

export type KernelOpaque = {
  startRegistration(code: string): Promise<{ readonly state: string; readonly request: string }>;
  finishRegistration(code: string, state: string, response: string): Promise<{ readonly record: string; readonly exportKey: Bytes }>;
  startLogin(code: string): Promise<{ readonly state: string; readonly request: string }>;
  /** `null` : le code est FAUX. Une réponse illisible lève : elle ne doit jamais compter comme un essai. */
  finishLogin(code: string, state: string, response: string): Promise<{ readonly finishRequest: string; readonly exportKey: Bytes } | null>;
  /** Arrête le calcul et rend la mémoire où le code a transité. */
  close(): void;
};

export type KernelOpaqueCall =
  | { readonly op: 'startRegistration'; readonly args: readonly [code: string] }
  | { readonly op: 'finishRegistration'; readonly args: readonly [code: string, state: string, response: string] }
  | { readonly op: 'startLogin'; readonly args: readonly [code: string] }
  | { readonly op: 'finishLogin'; readonly args: readonly [code: string, state: string, response: string] };

export type KernelOpaqueRequest = KernelOpaqueCall & { readonly id: number };
export type KernelOpaqueReply = { readonly id: number; readonly ok: true; readonly value: unknown } | { readonly id: number; readonly ok: false };
