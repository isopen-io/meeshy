/**
 * Un onglet fermé perd le jeton de sa session Kernel, gardé en mémoire seulement : la première ouverture de CHAQUE compte
 * après un chargement le dit (`firstSinceLaunch`, #22782) et la passerelle referme les sessions laissées. Échouée, elle
 * rend sa place, sauf si une autre a réussi entre-temps : l'annonce suivante refermerait la session de celle-là.
 */
export type KernelOpenings = { opening<T>(account: string | null, open: (first: boolean) => Promise<T>): Promise<T> };

type Place = { readonly isTaken: boolean; readonly hasOpened: boolean };

export function createKernelOpenings(): KernelOpenings {
  const places = new Map<string | null, Place>();
  const placeOf = (account: string | null): Place => places.get(account) ?? { isTaken: false, hasOpened: false };
  return {
    async opening(account, open) {
      const first = !placeOf(account).isTaken;
      places.set(account, { ...placeOf(account), isTaken: true });
      try {
        const grant = await open(first);
        places.set(account, { isTaken: true, hasOpened: true });
        return grant;
      } catch (error) {
        if (first && !placeOf(account).hasOpened) places.set(account, { isTaken: false, hasOpened: false });
        throw error;
      }
    },
  };
}
