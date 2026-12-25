/**
 * Un onglet fermé perd le jeton de sa session Kernel, gardé en mémoire seulement : la première ouverture après un
 * chargement le dit (`firstSinceLaunch`, #22782) et la passerelle referme les sessions laissées. Échouée, elle rend sa place.
 */
export type KernelOpenings = { opening<T>(open: (first: boolean) => Promise<T>): Promise<T> };

export function createKernelOpenings(): KernelOpenings {
  let opened = false;
  return {
    async opening(open) {
      const first = !opened;
      opened = true;
      try {
        return await open(first);
      } catch (error) {
        if (first) opened = false;
        throw error;
      }
    },
  };
}
