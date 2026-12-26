import type { KernelDepositCreateBody } from '@meeshy/shared/types/kernel-deposit';

import type { Bytes } from './bytes';
import type { KernelDepositSending, KernelDepositTicket } from './kernel-deposit-service';
import { KernelMessageRefused } from './kernel-laws';
import { KernelRefused } from './kernel-refusal';

/** L'ajout a été arrêté ici : rien n'a été refusé. */
export class KernelDepositStopped extends Error {
  constructor() {
    super('kernel deposit stopped');
  }
}

/**
 * La suite à donner à un échec (conception § 7). `unanswered` : pas de réponse, le même essai peut se refaire. Tout ce qu'on ne
 * nomme pas retombe sur le code : aucun refus n'est sans sortie.
 */
export type KernelDepositObstacle = 'needs-code' | 'code-required' | 'full' | 'account-expired' | 'unanswered';

export function depositObstacleOf(error: unknown): KernelDepositObstacle {
  if (error instanceof KernelDepositStopped) return 'unanswered';
  if (!(error instanceof KernelRefused)) return 'needs-code';
  switch (error.refusal.kind) {
    case 'deposit-code-required':
      return 'code-required';
    case 'full':
    case 'account-expired':
      return error.refusal.kind;
    case 'unreachable':
      return 'unanswered';
    default:
      return 'needs-code';
  }
}

export type KernelDepositJob = {
  readonly body: KernelDepositCreateBody;
  readonly sealPart: (index: number) => Promise<Bytes>;
  /** Le portillon d'un message, relu juste avant la validation (#26055) : il lève si le message ne se garde plus. */
  readonly beforeCommit?: (itemId: string) => void;
  /** La passerelle vient de dire où en est l'élément. */
  readonly started?: (ticket: KernelDepositTicket) => void;
};

/**
 * L'ajout d'UN élément, de la première ligne à la validation. Il ne tient ni session ni clé du coffre. Rejouer le même élément
 * ne le double pas : la passerelle le reconnaît à son sceau. Un jeton perdu se redemande UNE fois.
 *
 * `signal` arrête l'envoi et abandonne la ligne. Il n'interrompt ni la création ni la validation : une ligne créée sans
 * réponse lue ne pourrait plus être abandonnée, et une validation partie a pu garder l'élément. Le compte, lui, est tenu par
 * le transport : sous un autre, plus rien ne part, pas même un abandon.
 *
 * `true` : un essai précédent l'avait déjà gardé, sans qu'on le sache.
 */
export async function sendDeposit(service: KernelDepositSending, job: KernelDepositJob, signal: AbortSignal): Promise<boolean> {
  const check = (): void => {
    if (signal.aborted) throw new KernelDepositStopped();
  };
  const finish = async (id: string, token: string): Promise<void> => {
    try {
      for (let index = 0; index < job.body.partCount; index += 1) {
        check();
        const part = await job.sealPart(index);
        check();
        await service.uploadPart(id, index, part, token, signal);
      }
      check();
      job.beforeCommit?.(id);
    } catch (error) {
      const isRefused = error instanceof KernelMessageRefused;
      if (!signal.aborted && !isRefused) throw error;
      await service.abandon(id, token).catch(() => undefined);
      throw isRefused ? error : new KernelDepositStopped();
    }
    await service.commit(id, token);
  };

  for (let mayRenew = true; ; mayRenew = false) {
    check();
    const ticket: KernelDepositTicket = await service.start(job.body);
    job.started?.(ticket);
    if (ticket.isKept) return true;
    if (ticket.token === null) throw new KernelRefused({ kind: 'invalid' });
    try {
      await finish(ticket.id, ticket.token);
      return false;
    } catch (error) {
      if (!mayRenew || !(error instanceof KernelRefused) || error.refusal.kind !== 'deposit-token-invalid') throw error;
    }
  }
}
