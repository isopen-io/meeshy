import { KeyedMutex } from '../../utils/keyed-mutex';

/**
 * Les changements de contact d'un compte s'écrivent CHACUN SON TOUR (#26877).
 * Tous touchent la même ligne `User` : lancés ensemble, ils se feraient annuler
 * l'un l'autre jusqu'à épuiser les reprises de `withRetry`. Celles-ci restent
 * pour deux instances de la passerelle, qui ne partagent pas ce tour.
 *
 * Se prend APRÈS le verrou du numéro (`phone-number-lock`), jamais avant.
 */
const turns = new KeyedMutex();

export const inContactTurn = <T>(userId: string, write: () => Promise<T>): Promise<T> => turns.runExclusive(userId, write);
