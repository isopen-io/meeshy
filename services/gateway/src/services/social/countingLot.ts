import { errorIdentity } from '../../utils/error-identity';
import type { RawCommandPrisma } from './contentEvents';
import { releaseCountingReceipts, type CountingReceipts } from './countingReplays';

/**
 * Des événements d'un lot n'ont pas pu être comptés et le client doit RENVOYER
 * son lot (#26475). Le message ne reprend que le code de l'erreur d'origine :
 * celui de Prisma recopie les identifiants de la requête (#10782).
 */
export class UncountedEventsError extends Error {
  constructor(failures: readonly unknown[]) {
    const { name, code } = errorIdentity(failures[0]);
    super(`${failures.length} événement(s) non compté(s), à renvoyer (${code ?? name})`);
    this.name = 'UncountedEventsError';
  }
}

/** Le suivi d'UN lot pendant que ses effets s'écrivent. */
export type CountingLot<T> = {
  readonly counted: (items: readonly T[]) => void;
  readonly failed: (error: unknown) => void;
  /** Lève {@link UncountedEventsError} si un renvoi réparerait ce qui a échoué jusqu'ici. */
  readonly askForReplay: () => void;
};

/** Ligne illisible, champ obligatoire absent : la même écriture échouera toujours. */
const UNREADABLE_ROW_CODES: ReadonlySet<string> = new Set(['P2023', 'P2032']);

const failsForEver = (error: unknown): boolean => {
  const { name, code } = errorIdentity(error);
  return name === 'PrismaClientValidationError' || (code !== undefined && UNREADABLE_ROW_CODES.has(code));
};

/**
 * Écrit les effets d'un lot ; un événement RÉCLAMÉ (`receipts.claimed`) qui n'a
 * pas compté voit son reçu rendu, que le lot réussisse ou non : son renvoi, au
 * même `eventId`, comptera (#10553).
 *
 * Un renvoi ne se demande que dans les deux cas où il répare sans abîmer :
 *  - l'échec est PASSAGER — le client garde son lot tant que la porte répond en
 *    erreur, un échec définitif retiendrait sa file pour de bon ;
 *  - tout ce qui a compté tient un reçu — un ancien client n'identifie pas ses
 *    vues, et rejouer son lot les compterait deux fois.
 */
export async function countLot<T, Result>(
  prisma: RawCommandPrisma,
  receipts: CountingReceipts<T>,
  effects: (lot: CountingLot<T>) => Promise<Result>,
): Promise<Result> {
  const settled = new Set<T>();
  const passing: unknown[] = [];
  const lot: CountingLot<T> = {
    counted: (items) => items.forEach((item) => settled.add(item)),
    failed: (error) => { if (!failsForEver(error)) passing.push(error); },
    askForReplay: () => {
      if (passing.length > 0 && [...settled].every((item) => receipts.claimed.has(item))) throw new UncountedEventsError(passing);
    },
  };
  try {
    return await effects(lot);
  } finally {
    await releaseCountingReceipts(prisma, [...receipts.claimed].flatMap(([item, key]) => (settled.has(item) ? [] : [key])));
  }
}
