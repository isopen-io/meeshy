import type { ShownFile } from './arriving-file';
import type { QueuedSend } from './send-queue';
import { pendingKeysOf, type SendRunState } from './send-sheet-run';

const rankOf = ({ payload }: QueuedSend, file: ShownFile): number => (payload.kind === 'files' ? payload.files.findIndex((held) => held === file) : -1);

/** Ce fichier peut-il encore s'annuler ? Non dès qu'il est arrivé, ou que l'envoi est fini. */
export const isWithdrawable = (send: QueuedSend, state: SendRunState, file: ShownFile): boolean => {
  const rank = rankOf(send, file);
  return rank !== -1 && pendingKeysOf(state).length > 0 && !state.arrived.includes(rank) && !state.withdrawn.includes(rank);
};

export const withdrawFile = (send: QueuedSend, file: ShownFile): boolean => send.run.withdraw(rankOf(send, file));
