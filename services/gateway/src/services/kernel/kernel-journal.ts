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
  'KERNEL_INTERRUPTED_NOTICE',
  'KERNEL_LOCKED',
  'KERNEL_CODE_CHANGED',
  'KERNEL_CATEGORY_CODE_CHANGED',
  'KERNEL_DEPOSIT_SETTING_CHANGED',
  'KERNEL_DESTROY_PASSWORD_BLOCKED',
  'KERNEL_DESTROYED',
  'KERNEL_DESTROYED_BY_OWNER',
] as const;

export type KernelEventType = (typeof KERNEL_EVENT_TYPES)[number];

const LISTED: readonly KernelEventType[] = ['KERNEL_UNLOCKED', 'KERNEL_UNLOCK_FAILED', 'KERNEL_LOCKED', 'KERNEL_CODE_CHANGED', 'KERNEL_CREATED'];

/**
 * Un client déjà livré peint une ligne sur son seul `success`, sans lire `kind` : il garde les cinq types d'avant. Un
 * client qui nomme chaque événement demande tout (#21623) : effacements, code d'un dossier, ouvertures interrompues
 * (#26124), effacement refusé.
 */
export function kernelJournalTypes({ everything, interrupted }: { readonly everything: boolean; readonly interrupted: boolean }): readonly KernelEventType[] {
  if (everything) return KERNEL_EVENT_TYPES;
  return interrupted ? [...LISTED, 'KERNEL_UNLOCK_INTERRUPTED'] : LISTED;
}

/** L'appareil d'une ligne voyage dans ses métadonnées, que les vues du journal de sécurité masquent avec le reste de la trace. */
export function withDeviceLabel(metadata: Record<string, unknown> | undefined, context: { readonly deviceLabel: string | null } | null): Record<string, unknown> | undefined {
  return context?.deviceLabel ? { ...metadata, deviceLabel: context.deviceLabel } : metadata;
}

/** Modèle et système (#24492) ; une ligne d'avant ne garde que l'agent brut. */
export function journalDevice({ metadata, userAgent }: { readonly metadata: unknown; readonly userAgent: string | null }): string | null {
  const { deviceLabel } = (metadata ?? {}) as { readonly deviceLabel?: unknown };
  const device = typeof deviceLabel === 'string' ? deviceLabel : userAgent;
  return device ? device.slice(0, 120) : null;
}
