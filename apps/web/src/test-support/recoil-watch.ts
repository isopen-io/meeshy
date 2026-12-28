import { stubGlobal } from './global-patch';

/**
 * **LES REJEUX D'UNE LECTURE, SANS LES ATTENDRE** (#26657) — chaque recul d'une
 * seconde et plus se note et passe sur-le-champ ; les minuteries plus courtes
 * gardent leur délai. `restore` rend l'horloge du poste.
 */
export function watchRecoils(): { readonly recoils: readonly number[]; readonly restore: () => void } {
  const recoils: number[] = [];
  const realSetTimeout = globalThis.setTimeout;
  const restore = stubGlobal(globalThis, 'setTimeout', (run: () => void, ms?: number) => {
    const isRecoil = ms !== undefined && ms >= 900 && ms <= 120_000;
    if (isRecoil) recoils.push(ms);
    return realSetTimeout(run, isRecoil ? 0 : ms);
  });
  return { recoils, restore };
}
