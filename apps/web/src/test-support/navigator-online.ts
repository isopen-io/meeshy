/**
 * `navigator.onLine` bouchonné UNE fois (#21795, premier lot ; régression de
 * `dev` du 2026-12-05).
 *
 * POURQUOI UN HELPER ET PAS UN `defineProperty` SUR PLACE. `onLine` est un
 * ACCESSEUR porté par `Navigator.prototype`, pas une donnée propre à
 * `navigator`. Poser `{ value: false }` dessus crée donc une propriété PROPRE
 * qui MASQUE l'accesseur réel, et « remettre » `{ value: true }` ne le démasque
 * pas : elle laisse l'ombre en place pour tout le reste du processus `bun test`,
 * qui partage UN processus entre tous les fichiers. C'est la forme exacte de
 * l'ombre des 200 rouges du 2026-12-04 (#21658), transposée du prototype à
 * l'instance — et la seule restauration est le RETRAIT, que `stubGlobal` fait.
 *
 *     const rendre = stubOnline(false);
 *     afterEach(() => rendre());
 *
 * `avecHorsLigne` est la même chose pour le cas enveloppant, qui revient trois
 * fois dans le dépôt : elle rend la ligne même si `run` lève.
 */

import { stubGlobal, type RendreGlobal } from './global-patch';

/** Pose `navigator.onLine`, et rend une fonction qui RETIRE l'ombre. */
export const stubOnline = (enLigne: boolean): RendreGlobal => stubGlobal(navigator, 'onLine', enLigne);

/** Exécute `run` hors ligne, et rend la ligne même si `run` lève. */
export const avecHorsLigne = async (run: () => Promise<void>): Promise<void> => {
  const rendre = stubOnline(false);
  try {
    await run();
  } finally {
    rendre();
  }
};
