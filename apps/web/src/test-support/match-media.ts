/**
 * `prefers-reduced-motion` bouchonné UNE fois (#21721).
 *
 * Six fichiers de témoins écrivaient le même faux `matchMedia` à la main, et les
 * six le « rendaient » de la même façon fautive :
 *
 *     if (nativeMatchMedia !== undefined) window.matchMedia = nativeMatchMedia;
 *
 * Cette garde ne rend RIEN dans le seul cas pour lequel elle a été écrite —
 * quand il n'y avait pas de `matchMedia` avant, le faux reste posé pour tout le
 * reste du processus `bun test`, qui partage UN processus entre tous les
 * fichiers. La branche « il n'y en avait pas » est un `delete`, jamais un saut ;
 * `stubGlobal` le fait, et personne n'a plus à y penser.
 *
 * Le faux rendu ici est COMPLET là où les six copies étaient partielles : il
 * porte `onchange`, les deux paires d'écouteurs (`addEventListener` et les
 * `addListener` hérités, que certains composants utilisent encore) et
 * `dispatchEvent`. Une requête qui ne parle pas de mouvement rend `matches:
 * false`, ce qui est le comportement d'un navigateur par défaut.
 */

import { stubGlobal, type RendreGlobal } from './global-patch';

const REQUETE_DE_MOUVEMENT = 'prefers-reduced-motion';

const listeDeRequete = (requete: string, reduit: boolean): MediaQueryList =>
  ({
    matches: reduit && requete.includes(REQUETE_DE_MOUVEMENT),
    media: requete,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }) as unknown as MediaQueryList;

/**
 * Pose un `matchMedia` qui répond `reduit` à `prefers-reduced-motion`, et rend
 * une fonction qui REND l'état d'avant — par descripteur s'il y en avait un, par
 * retrait s'il n'y en avait pas.
 *
 *     const rendre = stubReducedMotion(true);
 *     afterEach(() => rendre());
 *
 * `reduit` accepte une FONCTION, parce que trois des six fichiers posaient leur
 * faux une seule fois dans un `beforeAll` et lisaient ensuite une variable
 * mutable à chaque requête — le réglage changeant d'un témoin à l'autre. Un
 * booléen capté à la pose aurait obligé à reposer le faux, donc à inventer un
 * second endroit où le rendre.
 *
 *     const rendre = stubReducedMotion(() => reducedMotion);
 */
export const stubReducedMotion = (reduit: boolean | (() => boolean)): RendreGlobal => {
  const estReduit = typeof reduit === 'function' ? reduit : () => reduit;
  return stubGlobal(globalThis, 'matchMedia', (requete: string) => listeDeRequete(requete, estReduit()));
};
