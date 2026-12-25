/**
 * Les types que My Kernel écrit dans le journal de sécurité, et ceux que
 * `GET /kernel/attempts` sert au propriétaire. `recordSecurityEvent` n'accepte
 * que cette liste : un type neuf ne peut pas être écrit sans y passer.
 */
export const KERNEL_EVENT_TYPES = [
  'KERNEL_CREATED',
  'KERNEL_UNLOCKED',
  'KERNEL_UNLOCK_FAILED',
  'KERNEL_UNLOCK_INTERRUPTED',
  'KERNEL_LOCKED',
  'KERNEL_CODE_CHANGED',
  'KERNEL_CATEGORY_CODE_CHANGED',
  'KERNEL_DESTROY_PASSWORD_BLOCKED',
  'KERNEL_DESTROYED',
  'KERNEL_DESTROYED_BY_OWNER',
] as const;

export type KernelEventType = (typeof KERNEL_EVENT_TYPES)[number];

const LISTED: readonly KernelEventType[] = ['KERNEL_UNLOCKED', 'KERNEL_UNLOCK_FAILED', 'KERNEL_LOCKED', 'KERNEL_CODE_CHANGED', 'KERNEL_CREATED'];

/**
 * Les ouvertures interrompues ne partent qu'à un client qui les demande
 * (#26124) : un client déjà livré peint tout `success: false` comme un échec.
 */
export function kernelJournalTypes({ interrupted }: { readonly interrupted: boolean }): KernelEventType[] {
  return interrupted ? [...LISTED, 'KERNEL_UNLOCK_INTERRUPTED'] : [...LISTED];
}
