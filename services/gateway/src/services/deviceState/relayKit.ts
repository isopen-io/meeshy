/** Deux gestes que chaque relais d'état partage : envoyer sans jamais lever, et taire un émetteur dont le verrou reste pris. */
import { ReachabilityBusyError } from '../phoneReachability/phoneReachabilityStore';

/** Un canal en panne ne défait jamais ce qui est déjà rangé. */
export const safely = (send: () => void): void => {
  try {
    send();
  } catch {
    /* rien : l'état est déjà rangé */
  }
};

/** Les états servis par ces émetteurs ; un émetteur dont le verrou reste pris se tait, toute autre erreur remonte. */
export async function servedUnlessBusy<State>(emitterIds: readonly string[], read: (emitterId: string) => Promise<State | null>): Promise<readonly State[]> {
  const served = await Promise.all(emitterIds.map(async (emitterId): Promise<readonly State[]> => {
    try {
      const state = await read(emitterId);
      return state === null ? [] : [state];
    } catch (error) {
      if (error instanceof ReachabilityBusyError) return [];
      throw error;
    }
  }));
  return served.flat();
}
