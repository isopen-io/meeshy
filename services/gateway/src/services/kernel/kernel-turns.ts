/**
 * Les ajouts d'un compte au Kernel : combien attendent, et chacun son tour (#25158).
 *
 * `kernel-room.ts` tient les plafonds quel que soit le nombre de demandes. Mais
 * toutes ensemble, elles se font relire la base les unes les autres, et ce que le
 * propriétaire demande attend derrière elles. Celles d'une même passerelle
 * passent donc l'une après l'autre. L'exactitude n'en dépend pas : entre deux
 * passerelles, le recompte en base départage.
 */
import { KERNEL_DEPOSIT_LIMITS } from '@meeshy/shared/types/kernel-deposit';
import { KeyedMutex } from '../../utils/keyed-mutex';
import { kernelRetryLater } from './kernel-errors';

/** Au-delà, la suivante commence : une demande que la base ne finit pas ne retient pas les autres. */
const LONGEST_TURN_MS = 5_000;
/** Ce qu'un compte peut commencer de dépôts en une heure ; un appareil, lui, ajoute un élément à la fois. */
const LONGEST_LINE = KERNEL_DEPOSIT_LIMITS.tokensPerHour;

export type KernelTurns = <T>(key: string, ask: () => Promise<T>) => Promise<T>;

/**
 * Les demandes sans réponse d'un compte, au plus `longest` (#26565) : chacune garde son corps en mémoire. Une demande se
 * compte dès son arrivée, avant sa première lecture : une base qui ne répond plus les retient là, pas à leur tour.
 */
export function kernelLine(longest: number = LONGEST_LINE): KernelTurns {
  const unanswered = new Map<string, number>();
  const inLine = (account: string) => unanswered.get(account) ?? 0;
  const leave = (account: string) => (inLine(account) > 1 ? unanswered.set(account, inLine(account) - 1) : unanswered.delete(account));

  return async (account, ask) => {
    if (inLine(account) >= longest) throw kernelRetryLater();
    unanswered.set(account, inLine(account) + 1);
    try {
      return await ask();
    } finally {
      leave(account);
    }
  };
}

/** Une demande de place à la fois par coffre. Une file par appelant : l'ajout avec code n'attend pas derrière des dépôts. */
export function kernelTurns(longestMs = LONGEST_TURN_MS): KernelTurns {
  const turns = new KeyedMutex();

  return (vaultId, ask) => new Promise((answer, refuse) => {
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
}
