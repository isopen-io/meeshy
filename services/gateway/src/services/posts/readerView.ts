import { createHash } from 'node:crypto';
import { KeyedMutex } from '../../utils/keyed-mutex';
import { withTimeout } from '../../utils/with-timeout';

/**
 * L'`_id` de la ligne d'un lecteur sur un post : la base refuse la seconde, que l'index unique du modèle y soit posé ou
 * non, et d'où que vienne le second appel (#26558).
 */
export const readerViewId = (collection: 'PostView' | 'AnonymousPostOpen', postId: string, readerId: string): string =>
  createHash('sha256').update(`${collection}:${postId}:${readerId}`).digest('hex').slice(0, 24);

const READER_TURN_MS = 10_000;

const readers = new KeyedMutex();

/**
 * Les lots de vues d'un même lecteur s'écrivent l'un après l'autre, dans l'ordre d'arrivée : une sortie qui doublait son
 * ouverture comptait une seconde vue. Vaut dans ce processus ; les autres lecteurs n'attendent pas. Un lot qui dépasse
 * dix secondes continue, sans retenir les suivants : mieux vaut une vue en trop qu'un lecteur dont plus rien ne compte.
 */
export async function readerViewsInTurn<T>(readerId: string, count: () => Promise<T>): Promise<T> {
  const { counted } = await readers.runExclusive(readerId, async () => {
    const counted = count();
    await withTimeout(Promise.allSettled([counted]), READER_TURN_MS).catch(() => undefined);
    return { counted };
  });
  return counted;
}
