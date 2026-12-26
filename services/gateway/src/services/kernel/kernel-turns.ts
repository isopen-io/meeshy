/**
 * Une demande de place à la fois par coffre (#25158).
 *
 * `kernel-room.ts` tient les plafonds quel que soit le nombre de demandes. Mais
 * toutes ensemble, elles se font relire la base les unes les autres, et ce que le
 * propriétaire demande attend derrière elles. Celles d'une même passerelle
 * passent donc l'une après l'autre. L'exactitude n'en dépend pas : entre deux
 * passerelles, le recompte en base départage.
 */
import { KeyedMutex } from '../../utils/keyed-mutex';

/** Au-delà, la suivante commence : une demande que la base ne finit pas ne retient pas les autres. */
const LONGEST_TURN_MS = 5_000;

export type KernelTurns = <T>(vaultId: string, ask: () => Promise<T>) => Promise<T>;

/** Une file par appelant : l'ajout avec code n'attend pas derrière des dépôts. */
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
