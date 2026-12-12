import { afterAll } from 'bun:test';

import { sessionStore } from '@/lib/api/session';

/**
 * LA SESSION D'UN FICHIER DE TÉMOINS NE SURVIT PAS AU FICHIER (#23488, suite
 * d'#23487 et d'#23493).
 *
 * `sessionStore` est un magasin de MODULE : `bun test` joue toute la suite du
 * web dans UN processus, donc une session posée et jamais rendue est l'identité
 * de tous les fichiers suivants. Et elle ne coûte pas seulement un mauvais
 * verdict d'accès : `appQueryClient` s'abonne au magasin et **vide tout le
 * cache** à chaque changement d'identité (`lib/api/query-client.ts`) — une
 * session laissée posée est donc un état PERMANENT, pas une fenêtre.
 *
 * POURQUOI UN APPEL EXPLICITE, ET PAS UN `afterEach` PRÉCHARGÉ
 *
 * L'autre forme — un module d'isolation dans le `preload` de `bunfig.toml`,
 * comme `presence-isolation.ts` — rendrait la famille entière d'une ligne, et
 * **retirerait sa session aux fichiers qui la posent dans un hook
 * d'installation et la relisent dans leurs corps**. C'est la mesure qui a
 * écarté cette forme pour la langue d'interface (#23475), et le chevauchement
 * entre fichiers est mesuré (#21431). Un fichier demande donc l'isolation ;
 * elle ne lui est pas imposée.
 *
 * POURQUOI `afterAll` ET PAS `afterEach`
 *
 * Le BORD du fichier est le seul endroit où rendre ne coûte rien : un
 * `afterEach` ferait, à chaque témoin, une transition d'identité de plus —
 * donc un vidage de cache de plus — alors que la seule chose à garantir est
 * qu'au moment où le fichier suivant commence, l'identité est celle qu'il
 * aurait trouvée sans nous.
 *
 * La valeur rendue est le DÉFAUT du module (`anonymous`), pas une capture : au
 * moment où ce module s'évalue, le magasin porte déjà ce qu'un fichier
 * précédent y a laissé, donc une capture propagerait la fuite au lieu de la
 * fermer.
 *
 * POURQUOI L'ÉCRITURE EST GARDÉE
 *
 * `setState` pose l'état d'abord, PUIS notifie ses abonnés — la session est donc
 * déjà rendue même si un abonné réagit mal. Et ils peuvent : un composant qu'un
 * fichier a laissé monté, ou un `appQueryClient` dont le vidage touche un React
 * sans fenêtre, lève au cœur de la notification. La même garde que
 * `presence-isolation.ts`, pour la même raison mesurée (#21424).
 */
export const isolateSessionStore = (): void => {
  afterAll(() => {
    try {
      sessionStore.setState({ session: { status: 'anonymous' } });
    } catch {
      return;
    }
  });
};
