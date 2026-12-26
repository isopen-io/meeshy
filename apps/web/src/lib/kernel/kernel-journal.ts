import type { KernelKey } from '@/lib/i18n-kernel';

import type { KernelAttemptRow } from './kernel-wire';

/** Une pause, un avis envoyé ou un effacement n'a ni réussi ni échoué, et l'issue d'un type inconnu ne se devine pas. */
export type KernelJournalMark = 'succeeded' | 'failed' | 'notice' | 'paused' | 'erased' | 'other';
type KernelJournalEvent = { readonly name: KernelKey; readonly mark: 'outcome' | Exclude<KernelJournalMark, 'succeeded' | 'failed'> };

const OTHER: KernelJournalEvent = { name: 'kernel.journal.other', mark: 'other' };

/** Les types que la passerelle écrit (`KERNEL_EVENT_TYPES`), sous les noms de l'iPhone (`KernelJournalEvent`). */
const EVENTS: ReadonlyMap<string, KernelJournalEvent> = new Map([
  ['KERNEL_UNLOCKED', { name: 'kernel.journal.opened', mark: 'outcome' }],
  ['KERNEL_UNLOCK_FAILED', { name: 'kernel.journal.openFailed', mark: 'outcome' }],
  ['KERNEL_UNLOCK_INTERRUPTED', { name: 'kernel.journal.openInterrupted', mark: 'outcome' }],
  ['KERNEL_INTERRUPTED_NOTICE', { name: 'kernel.journal.interruptedNotice', mark: 'notice' }],
  ['KERNEL_LOCKED', { name: 'kernel.journal.paused', mark: 'paused' }],
  ['KERNEL_CREATED', { name: 'kernel.journal.created', mark: 'outcome' }],
  ['KERNEL_CODE_CHANGED', { name: 'kernel.journal.codeChanged', mark: 'outcome' }],
  ['KERNEL_CATEGORY_CODE_CHANGED', { name: 'kernel.journal.folderCodeChanged', mark: 'outcome' }],
  ['KERNEL_DEPOSIT_SETTING_CHANGED', { name: 'kernel.journal.depositSettingChanged', mark: 'outcome' }],
  ['KERNEL_DESTROY_PASSWORD_BLOCKED', { name: 'kernel.journal.erasureBlocked', mark: 'outcome' }],
  ['KERNEL_DESTROYED', { name: 'kernel.journal.erased', mark: 'erased' }],
  ['KERNEL_DESTROYED_BY_OWNER', { name: 'kernel.journal.erasedByOwner', mark: 'erased' }],
] satisfies readonly (readonly [string, KernelJournalEvent])[]);

export const KERNEL_JOURNAL_KINDS: readonly string[] = [...EVENTS.keys()];

/** Ce qu'une ligne du journal raconte, prêt à montrer et à dire. */
export function journalLineOf({ kind, succeeded }: Pick<KernelAttemptRow, 'kind' | 'succeeded'>): { readonly name: KernelKey; readonly mark: KernelJournalMark } {
  const { name, mark } = EVENTS.get(kind) ?? OTHER;
  return { name, mark: mark === 'outcome' ? (succeeded ? 'succeeded' : 'failed') : mark };
}
