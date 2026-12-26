import type { PollViewerResults } from '@meeshy/shared/types/poll';

import type { Message } from '@/lib/api/types';

import type { KernelKeptRefusal } from './kernel-kept-gate';

/**
 * Tout ce que le fil sait d'un message AU MOMENT DU GESTE (#26055) : rien d'arrivé après n'entre dans la copie. Les messages
 * du cache ne se modifient jamais sur place, les garder suffit donc à figer.
 */
export type KernelKeptSource = {
  readonly message: Message;
  /** Le message cité, quand le fil l'a en mémoire. */
  readonly quoted?: Message | undefined;
  /** Les comptes que l'écran montre. */
  readonly poll?: PollViewerResults | undefined;
  readonly authorName: string;
  readonly conversationTitle: string;
  readonly conversationType?: string | undefined;
  readonly wasE2EE: boolean;
  /** Les langues de l'écran : l'extrait de la feuille se lit comme la bulle. */
  readonly languages: readonly string[];
  readonly keptAtMs: number;
  /** Le portillon, relu dans l'état local juste avant la validation. */
  readonly recheck: () => KernelKeptRefusal | null;
};
