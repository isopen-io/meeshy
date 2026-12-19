/**
 * La marque de l'expéditeur tenu dans le silence (#22460) : sa FORME et sa PRISE, extraites de `bringService.ts`
 * (#24876) — le seul endroit qui sait comparer une marque octet par octet et la consommer d'un seul passage.
 */
import type { CacheStore } from '../CacheStore';

export type SilenceCache = Pick<CacheStore, 'get' | 'getStrict' | 'advanceStrict'>;

/**
 * L'expéditeur tenu dans le silence (#22460) : la marque est posée AVANT d'effacer l'état, donc aucune annulation
 * ne tombe entre les deux. Elle dit si le Bring avait sonné, pour que ses appareils voient le même arrêt qu'à
 * l'ordinaire. Échu ⇒ pas de marque. Une marque non écrite se journalise et l'annulation retombe sur 404 (assumé).
 */
export type Silence = { readonly fromUserId: string; readonly toUserId: string; readonly rang: boolean };

/**
 * Une marque se CONSOMME par un passage conditionnel vers sa forme « prise » (#24876), jamais par `get` puis `del` :
 * deux annulations concurrentes ne l'annoncent qu'une fois, et la forme prise dit encore si l'annulation qui l'a
 * consommée a sonné — de quoi rattraper un « a sonné » posé APRÈS elle. L'ordre des clés est fixe : la marque se
 * compare octet par octet. La forme prise n'a pas de `fromUserId` à sa racine : une passerelle d'avant ce lot (retour
 * arrière) la lit absente, donc 404, jamais une seconde annulation.
 */
export const markOf = (pair: { readonly fromUserId: string; readonly toUserId: string }, rang: boolean, taken = false): string => {
  const mark = { fromUserId: pair.fromUserId, toUserId: pair.toUserId, rang };
  return JSON.stringify(taken ? { taken: mark } : mark);
};

/** `won` : cette lecture a pris la marque ; sinon une annulation concurrente l'a prise, et c'est elle qui annonce. */
export type TakenSilence = Silence & { readonly won: boolean };

/**
 * Consommée au premier usage : une seconde annulation rend 404, comme à l'ordinaire. Illisible ⇒ absente. Deux
 * annulations qui l'ont lue ensemble rendent 200 toutes deux et une seule annonce, comme deux annulations ordinaires
 * qui ont lu ensemble le Bring en vol (#24876, course 3).
 */
export async function takeSilenceMark(cache: SilenceCache, key: string, actorId: string, ttlSeconds: number): Promise<TakenSilence | null> {
  try {
    const first = liveSilence(await cache.get(key), actorId);
    if (!first) return null;
    let current: { readonly raw: string; readonly silence: Silence } | null = first;
    for (let attempt = 0; current && attempt < TAKE_ATTEMPTS; attempt += 1) {
      if (await cache.advanceStrict(key, current.raw, markOf(current.silence, current.silence.rang, true), ttlSeconds)) {
        return { ...current.silence, won: true };
      }
      current = liveSilence(await cache.getStrict(key), actorId);
    }
    return { ...first.silence, won: false };
  } catch {
    return null;
  }
}

/** Une marque « a sonné » posée entre la lecture et la prise se reprend (#24876) ; prise ou effacée ⇒ une autre l'a. */
const TAKE_ATTEMPTS = 3;

function liveSilence(raw: string | null, actorId: string): { readonly raw: string; readonly silence: Silence } | null {
  if (!raw) return null;
  const silence = JSON.parse(raw) as Partial<Silence>;
  if (silence.fromUserId !== actorId || typeof silence.toUserId !== 'string') return null;
  return { raw, silence: { fromUserId: silence.fromUserId, toUserId: silence.toUserId, rang: silence.rang === true } };
}
