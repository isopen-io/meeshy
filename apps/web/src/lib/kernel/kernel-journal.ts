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

/** Ce qu'une ligne du journal raconte, prêt à montrer et à dire. Une passerelle ancienne tait le type : reste l'issue. */
export function journalLineOf({ kind, succeeded }: Pick<KernelAttemptRow, 'kind' | 'succeeded'>): { readonly name: KernelKey; readonly mark: KernelJournalMark } {
  if (kind === '') return succeeded ? { name: 'kernel.attempt.succeeded', mark: 'succeeded' } : { name: 'kernel.attempt.failed', mark: 'failed' };
  const { name, mark } = EVENTS.get(kind) ?? OTHER;
  return { name, mark: mark === 'outcome' ? (succeeded ? 'succeeded' : 'failed') : mark };
}

type Marks = readonly (readonly [mark: string, name: string])[];

/** L'ordre compte : un Android dit aussi « Linux », un iPhone « like Mac OS X ». */
const SYSTEMS: Marks = [['iPhone', 'iPhone'], ['iPad', 'iPad'], ['Android', 'Android'], ['okhttp', 'Android'], ['Macintosh', 'Mac'], ['Darwin', 'iOS'], ['Windows', 'Windows'], ['Linux', 'Linux']];
/** L'ordre compte : Edge et Opera disent aussi « Chrome », et Chrome « Safari ». */
const APPS: Marks = [['Meeshy', 'Meeshy'], ['Edg', 'Edge'], ['OPR/', 'Opera'], ['Firefox/', 'Firefox'], ['FxiOS/', 'Firefox'], ['Chrome/', 'Chrome'], ['CriOS/', 'Chrome'], ['Safari/', 'Safari']];

/** Un appareil lisible, tiré du texte brut noté par la passerelle : l'app et le système, jamais plus (`KernelJournalDevice` d'iOS). Illisible, il se montre tel quel. */
export function journalDeviceOf(agent: string): string {
  const known = [APPS, SYSTEMS].flatMap((marks) => marks.find(([mark]) => agent.includes(mark))?.[1] ?? []);
  return known.length === 0 ? agent : known.join(' · ');
}
