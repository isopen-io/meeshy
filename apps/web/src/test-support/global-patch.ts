/**
 * Le pas-de-deux du descripteur, pour ce qui n'est PAS un prototype (#21721,
 * suite d'#21718).
 *
 * `apps/web` est le SEUL projet du dépôt à tester sous `bun test`, qui partage
 * **UN** processus entre tous les fichiers de témoins : un global posé et jamais
 * rendu contamine tout ce qui s'exécute après lui, exactement comme l'ombre de
 * prototype qui a rendu 200 rouges le 2026-12-04 (#21658). Mesuré sur la tête de
 * `dev` du 2026-12-05 : 375 poses de globals dans 150 fichiers, dont 69 de
 * `window.matchMedia`, 40 de `globalThis.fetch` et 28 des deux jumeaux d'images
 * — cette dernière famille étant EXACTEMENT celle des 199 rouges d'#21658.
 *
 * L'OPÉRATION est la même que celle d'`./prototype-patch` : capturer le
 * descripteur PROPRE d'avant, rendre par `Object.defineProperty` s'il y en avait
 * un et par `Reflect.deleteProperty` s'il n'y en avait pas. Ce module ne la
 * réécrit donc pas — il la NOMME pour sa cible, et il ajoute la seule chose
 * qu'un global demande de plus : un refus LISIBLE quand la propriété n'est pas
 * réinscriptible.
 *
 * POURQUOI CE REFUS. `GlobalRegistrator` rend certains globals non
 * configurables ; `src/test-support/happy-dom-environment.ts` mesure le piège
 * sur `document`, dont l'affectation directe lève « Attempted to assign to
 * readonly property » — et le mock fantôme laissé derrière fuit vers le fichier
 * suivant, 21 témoins d'autres fichiers rougissant pour cette seule cause. Un
 * `Object.defineProperty` nu y rend « Cannot redefine property: document », qui
 * ne dit ni que l'environnement est en cause, ni quoi faire. Celui-ci le dit.
 *
 * LA FORME ATTENDUE D'UN APPELANT, et c'est tout ce qu'il a à retenir :
 *
 *     const rendre = stubGlobal(globalThis, 'fetch', fauxFetch);
 *     afterEach(() => rendre());
 *
 * Ce qu'il ne doit PLUS écrire, et que `scripts/check-test-global-restoration.mjs`
 * compte :
 *
 *     const avant = window.matchMedia;
 *     window.matchMedia = faux;
 *     if (avant !== undefined) window.matchMedia = avant;   // ← ne rend RIEN
 *                                                           //   si `avant` était
 *                                                           //   `undefined` : le
 *                                                           //   faux reste posé
 *                                                           //   pour tout le run.
 */

import { patchPrototype, type RendrePrototype } from './prototype-patch';

export type RendreGlobal = RendrePrototype;

type Global = object;

/**
 * Une propriété non configurable ne se rend pas, donc elle ne se pose pas : le
 * `Object.defineProperty` lèverait, et le message natif n'aide pas. Celui-ci
 * nomme la cause mesurée et la seule sortie.
 */
const refuserSiNonReinscriptible = (cible: Global, cle: PropertyKey): void => {
  const avant = Object.getOwnPropertyDescriptor(cible, cle);
  if (avant === undefined || avant.configurable === true) return;
  throw new Error(
    `global-patch : \`${String(cle)}\` n'est pas réinscriptible sur cette cible, donc elle ne peut pas être rendue.` +
      " C'est en général `GlobalRegistrator` qui l'a figée (cf. `src/test-support/happy-dom-environment.ts`) :" +
      " le remède est de borner l'enregistrement du DOM autour du témoin, pas de forcer la pose — un faux laissé" +
      ' derrière une pose qui lève fuit vers tous les fichiers suivants.',
  );
};

/**
 * Pose `descripteur` sur `cible[cle]` et rend une fonction qui REND l'état
 * d'avant. La fonction rendue est idempotente, et sans effet si quelqu'un a
 * reposé la propriété depuis : elle ne défait que SA pose.
 */
export const patchGlobal = (cible: Global, cle: PropertyKey, descripteur: PropertyDescriptor): RendreGlobal => {
  refuserSiNonReinscriptible(cible, cle);
  return patchPrototype(cible, cle, descripteur);
};

/** Remplace une fonction ou une valeur globale. Le cas nominal. */
export const stubGlobal = (cible: Global, cle: PropertyKey, valeur: unknown): RendreGlobal =>
  patchGlobal(cible, cle, { value: valeur });

/**
 * Pose la MÊME valeur sur plusieurs cibles DISTINCTES — `document` et `window`,
 * par exemple.
 *
 * **`window`, `globalThis` et `self` n'en sont PAS trois** : mesuré sous
 * `GlobalRegistrator.register()`, la seule façon dont un témoin du web obtient un
 * `window`, les trois identités sont vraies — c'est UN objet, et poser sur l'un
 * se lit sur les autres. Un témoin qui écrit les deux lignes ne se protège de
 * rien ; il écrit la seconde deux fois.
 */
export const stubGlobalOn = (cibles: readonly Global[], cle: PropertyKey, valeur: unknown): RendreGlobal =>
  patchGlobals(cibles.map((cible) => [cible, cle, { value: valeur }] as const));

/** Pose plusieurs descripteurs et rend tout, dans l'ordre INVERSE de la pose. */
export const patchGlobals = (
  entrees: ReadonlyArray<readonly [Global, PropertyKey, PropertyDescriptor]>,
): RendreGlobal => {
  const rendus = entrees.map(([cible, cle, descripteur]) => patchGlobal(cible, cle, descripteur));
  return () => {
    for (const rendre of [...rendus].reverse()) rendre();
  };
};
