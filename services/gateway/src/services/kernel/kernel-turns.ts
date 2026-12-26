/**
 * Une demande de place à la fois par coffre (#25158).
 *
 * `kernel-room.ts` tient les plafonds quel que soit le nombre de demandes. Mais
 * toutes ensemble, elles se font relire la base les unes les autres, et ce que le
 * propriétaire demande attend derrière elles. Celles d'une même passerelle
 * passent donc l'une après l'autre. L'exactitude n'en dépend pas : entre deux
 * passerelles, le recompte en base départage.
 *
 * La file a une longueur maximale (#26565) : chaque demande sans réponse garde son
 * corps en mémoire, et une base en panne les accumulerait sans fin.
 */
import { KERNEL_DEPOSIT_LIMITS } from '@meeshy/shared/types/kernel-deposit';
import { KeyedMutex } from '../../utils/keyed-mutex';
import { kernelRetryLater } from './kernel-errors';

/** Au-delà, la suivante commence : une demande que la base ne finit pas ne retient pas les autres. */
const LONGEST_TURN_MS = 5_000;
/** Ce qu'un compte peut commencer de dépôts en une heure ; un appareil, lui, ajoute un élément à la fois. */
const LONGEST_LINE = KERNEL_DEPOSIT_LIMITS.tokensPerHour;

export type KernelTurns = <T>(vaultId: string, ask: () => Promise<T>) => Promise<T>;

/** Une file par appelant : l'ajout avec code n'attend pas derrière des dépôts. */
export function kernelTurns(longestMs = LONGEST_TURN_MS, longestLine: number = LONGEST_LINE): KernelTurns {
  const turns = new KeyedMutex();
  /** Les demandes sans réponse de chaque coffre, celle qui a dépassé son tour comprise. */
  const unanswered = new Map<string, number>();
  const line = (vaultId: string) => unanswered.get(vaultId) ?? 0;
  const enter = (vaultId: string) => unanswered.set(vaultId, line(vaultId) + 1);
  const leave = (vaultId: string) => (line(vaultId) > 1 ? unanswered.set(vaultId, line(vaultId) - 1) : unanswered.delete(vaultId));

  const inTurn = <T>(vaultId: string, ask: () => Promise<T>) => new Promise<T>((answer, refuse) => {
    const turn = async () => {
      let timer: NodeJS.Timeout | undefined;
      const over = new Promise<void>((resolve) => { timer = setTimeout(resolve, longestMs); });
      try {
        await Promise.race([ask().then(answer, refuse), over]);
      } finally {
        clearTimeout(timer);
      }
    };
    turns.runExclusive(vaultId, turn).catch(refuse);
  });

  return async (vaultId, ask) => {
    if (line(vaultId) >= longestLine) throw kernelRetryLater();
    enter(vaultId);
    try {
      return await inTurn(vaultId, ask);
    } finally {
      leave(vaultId);
    }
  };
}
