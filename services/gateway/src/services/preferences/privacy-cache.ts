/**
 * L'UNIQUE mémoire des préférences de confidentialité côté serveur.
 *
 * ## Pourquoi ce module existe
 *
 * Une même préférence — « montrer mes accusés de lecture », « mon statut en
 * ligne », « mon vu à », « que je suis en train d'écrire » — gouverne SIX portes
 * de diffusion, servies par des objets différents :
 *
 * | Porte | Lecteur |
 * |---|---|
 * | indicateur de frappe | `StatusHandler` |
 * | accusés de livraison | `MessageHandler` |
 * | drain de reconnexion | `MeeshySocketIOManager` |
 * | statut en ligne, « vu à » | `PresenceVisibilityService` |
 * | accusés de lecture (diffusion) | `broadcastReadStatus`, depuis TROIS plugins de routes |
 * | accusés de lecture (exposition) | `MessageReadStatusService` |
 *
 * Chacun mémoïsait dans son coin : cinq `Map` d'instance de
 * `PrivacyPreferencesService` — le gestionnaire Socket.IO, le singleton de
 * présence et un par plugin de routes, chacune avec son propre `setInterval` de
 * nettoyage — plus un cache statique dans `MessageReadStatusService`. Six copies
 * de la même donnée, six horloges, et **aucun point où une écriture pouvait les
 * atteindre** : `PrivacyPreferencesService.invalidateCache` existait sans le
 * moindre appelant, et l'y brancher n'aurait purgé qu'une copie sur six.
 *
 * Conséquence vécue : couper ses accusés de lecture prenait effet jusqu'à cinq
 * minutes plus tard, pendant lesquelles le serveur diffusait exactement ce que
 * l'utilisateur venait de demander de taire — pendant que l'écran lui confirmait
 * que le réglage était pris.
 *
 * ## La règle
 *
 * Une donnée, un cache. Il vit au niveau MODULE, à côté du résolveur dont il
 * mémoïse le résultat (`privacy-storage.ts`) — pas dans une instance, parce que
 * les instances se comptent par plugin et par requête. Toute porte d'écriture
 * appelle `invalidatePrivacyPreferences(userId)` : un seul point d'entrée,
 * atteignable sans tenir la référence d'un service, donc sans câblage.
 *
 * `BoundedTtlCache` plutôt qu'une `Map` : elle borne la mémoire et expire seule,
 * sans le `setInterval` qui, capturant `this`, empêchait la collecte de chaque
 * instance de `PrivacyPreferencesService`.
 *
 * ## Ce qu'on ne met PAS en cache
 *
 * Les échecs. `loadStoredPrivacyPreferences` ne rattrape rien et ce module non
 * plus : un incident transitoire de base ne doit pas figer un repli pour cinq
 * minutes. Chaque appelant garde son propre repli, et la lecture suivante
 * retente.
 *
 * **Le repli appartient à l'appelant, et il n'est pas le même partout** — cette
 * phrase disait « tous « ouvert », tout le monde reste visible », ce qui décrit
 * cinq appelants sur six et ne prescrit rien. Le discriminant, mesuré (#4530) :
 *
 * | ce que la préférence décide | repli | appelants |
 * |---|---|---|
 * | si un CHAMP part dans une charge qui part de toute façon | **ouvert** — se fermer priverait tout le monde d'un contenu sur la foi d'un incident | `PrivacyPreferencesService` (×2), `MessageReadStatusService._loadReadReceiptOptOuts`, `forward-source-visibility` (×2) |
 * | à QUI la charge est adressée | **restrictif** — la room de l'acteur : il reste synchronisé, l'audience ne s'élargit pas | `routes/messages-writes.ts` (`attachment-status:updated`) |
 * | si la charge part DU TOUT — elle est elle-même un accusé de lecture | **restrictif** — rien n'est rangé ni diffusé, la requête échoue et se refera | `routes/conversations/shared-translations.ts` (partage d'une traduction faite sur l'appareil) |
 *
 * Et un appelant SANS repli à lui n'hérite pas d'un défaut raisonnable : il
 * hérite du `catch` qui l'entoure. Celui de la diffusion ne se replie sur rien
 * — il journalise et passe —, si bien qu'une lecture en échec faisait
 * DISPARAÎTRE l'événement pendant que la route rendait 200.
 */

import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { BoundedTtlCache } from '../../utils/bounded-cache.js';
import {
  loadStoredPrivacyPreferences,
  type StoredPrivacyPreferences,
} from './privacy-storage.js';

/**
 * TTL de 5 min : les préférences changent rarement, et une écriture purge —
 * l'expiration ne rattrape donc plus qu'un changement venu d'un AUTRE processus
 * de gateway, jamais celui de l'utilisateur qui vient de régler.
 *
 * Borne de 5000 entrées, alignée sur les autres caches chauds de la gateway.
 */
const PRIVACY_PREFERENCES_CACHE = new BoundedTtlCache<string, StoredPrivacyPreferences>({
  maxSize: 5000,
  ttlMs: 5 * 60 * 1000,
});

/** Un utilisateur sans réglage stocké est un résultat comme un autre : le
 *  mémoïser évite de repayer la requête à chaque accusé qu'il déclenche. */
const NOTHING_STORED: StoredPrivacyPreferences = Object.freeze({});

/**
 * Borne de la carte des lectures EN VOL, alignée sur celle du cache de valeurs.
 *
 * Elle n'est pas décorative : une entrée vit par identifiant EN COURS de
 * lecture, et le seul cas où elle ne se retire pas d'elle-même est une promesse
 * qui ne se règle JAMAIS. La borne est ce qui transforme cette fuite en une
 * dépense fixe — l'entrée la plus ancienne est évincée (FIFO), ce qui ne coûte
 * au pire qu'une lecture dupliquée pour un appelant ultérieur.
 */
export const PRIVACY_PREFERENCES_IN_FLIGHT_MAX = 5000;

/**
 * Les lectures EN VOL, par utilisateur — la pièce qui manquait entre « lire le
 * cache » et « lire la base ».
 *
 * Sans elle, K appels concurrents pour le MÊME identifiant sur un cache froid
 * déclenchaient K allers-retours dont K−1 de travail jeté (#21008). Le motif a
 * un nom — *cache stampede* — et il est invisible aux témoins de valeur :
 * chaque appel rend la bonne réponse. Il se payait au démarrage du processus,
 * après une invalidation, et sur toute cohorte qui revient en même temps —
 * c'est-à-dire sur une tempête de reconnexion, le moment précis où la passerelle
 * a le moins de marge.
 *
 * **Elle est SANS TTL, délibérément.** L'entrée se retire dans les deux issues
 * de la promesse, synchronement, dans le premier gestionnaire attaché à la
 * lecture ; une expiration n'aurait donc rien à rattraper qu'un règlement, et
 * elle introduirait un état — « en vol mais expiré » — dont la suppression ne
 * peut plus être distinguée de celle d'une entrée NEUVE pour le même
 * identifiant. La borne de taille suffit à ce qu'elle garde.
 *
 * **Et une promesse en vol ne survit PAS à son rejet.** La retenir mémoriserait
 * la panne et la servirait à tous les appelants suivants — l'inverse exact du
 * fail-OPEN que ce module tient (voir l'en-tête : les échecs ne se mémoïsent
 * pas).
 */
const PRIVACY_PREFERENCES_IN_FLIGHT = new BoundedTtlCache<
  string,
  Promise<StoredPrivacyPreferences>
>({ maxSize: PRIVACY_PREFERENCES_IN_FLIGHT_MAX });

/**
 * Résout les préférences stockées, en ne demandant à la base que ce qui manque.
 *
 * Rend une entrée pour CHAQUE identifiant demandé — `{}` quand la base ne porte
 * rien pour lui. Les deux lecteurs traitent déjà l'absence de clé comme « le
 * défaut s'applique », l'entrée vide leur est donc transparente.
 *
 * Ne rattrape aucune erreur : voir l'en-tête du module.
 */
export async function loadPrivacyPreferencesCached(
  prisma: PrismaClient,
  userIds: ReadonlyArray<string>
): Promise<Map<string, StoredPrivacyPreferences>> {
  const resolved = new Map<string, StoredPrivacyPreferences>();
  const awaited: Array<readonly [string, Promise<StoredPrivacyPreferences>]> = [];
  const misses: string[] = [];

  for (const userId of new Set(userIds)) {
    const cached = PRIVACY_PREFERENCES_CACHE.get(userId);
    if (cached) {
      resolved.set(userId, cached);
      continue;
    }
    const inFlight = PRIVACY_PREFERENCES_IN_FLIGHT.get(userId);
    if (inFlight) {
      awaited.push([userId, inFlight]);
      continue;
    }
    misses.push(userId);
  }

  if (misses.length > 0) {
    // UNE requête pour le lot, puis une promesse PAR identifiant : c'est le
    // grain de la carte en vol, et il est imposé par les appelants — ils
    // demandent des lots qui se CHEVAUCHENT (un éventail par conversation, une
    // page de membres), jamais le même lot deux fois. Dédoublonner au grain du
    // lot ne joindrait donc presque jamais.
    const batch = loadStoredPrivacyPreferences(prisma, misses);

    for (const userId of misses) {
      // Le retrait est SYNCHRONE dans le premier gestionnaire attaché à la
      // lecture, dans les DEUX issues : un retrait différé (`.finally` sur une
      // chaîne détachée) laisserait un appelant voir l'entrée d'une lecture
      // déjà rejetée, et c'est exactement la panne mémorisée que ce module
      // refuse. L'identité est comparée pour qu'une entrée ÉVINCÉE puis
      // reconstituée par un autre appelant ne soit pas retirée par la nôtre.
      const forget = (): void => {
        if (PRIVACY_PREFERENCES_IN_FLIGHT.get(userId) === perId)
          PRIVACY_PREFERENCES_IN_FLIGHT.delete(userId);
      };

      const perId: Promise<StoredPrivacyPreferences> = batch.then(
        (stored) => {
          forget();
          const preferences = stored.get(userId) ?? NOTHING_STORED;
          PRIVACY_PREFERENCES_CACHE.set(userId, preferences);
          return preferences;
        },
        (error) => {
          forget();
          throw error;
        }
      );

      PRIVACY_PREFERENCES_IN_FLIGHT.set(userId, perId);
      awaited.push([userId, perId]);
    }
  }

  if (awaited.length === 0) return resolved;

  // `Promise.all` attache un gestionnaire à CHACUNE : une lecture qui lève ne
  // laisse donc aucun rejet sans écouteur, quel que soit le nombre de promesses
  // jointes (§ Critical Gotchas, `void p`). L'appelant qui a REJOINT la lecture
  // d'un autre hérite de son échec — c'est la contrepartie assumée de la
  // déduplication, et elle est sans conséquence pour les portes de diffusion :
  // leur repli est le leur, et la lecture SUIVANTE repart de la base.
  const settled = await Promise.all(awaited.map(([, pending]) => pending));
  awaited.forEach(([userId], index) => resolved.set(userId, settled[index]));

  return resolved;
}

/**
 * Le point d'entrée que TOUTE porte d'écriture doit appeler.
 *
 * Purge un seul utilisateur : une écriture n'a aucune raison de refroidir la
 * mémoire des autres, et le faire rendrait chaque réglage coûteux à l'échelle
 * d'un serveur chargé.
 */
export function invalidatePrivacyPreferences(userId: string): void {
  PRIVACY_PREFERENCES_CACHE.delete(userId);
}

/** Remise à zéro complète — pour l'isolation des tests et `clearCache()`.
 *
 *  Les DEUX structures sont vidées : une lecture en vol oubliée ferait joindre
 *  un témoin à la lecture du précédent, et le compte de requêtes qu'il mesure
 *  cesserait de décrire ce qu'il croit décrire. Une promesse ainsi oubliée se
 *  règle quand même — son `forget` ne trouve plus son entrée et ne fait rien. */
export function clearPrivacyPreferencesCache(): void {
  PRIVACY_PREFERENCES_CACHE.clear();
  PRIVACY_PREFERENCES_IN_FLIGHT.clear();
}

/** Nombre d'utilisateurs actuellement mémoïsés (métriques). */
export function privacyPreferencesCacheSize(): number {
  return PRIVACY_PREFERENCES_CACHE.size;
}

/** Nombre de lectures actuellement EN VOL (métriques, et témoin de borne). */
export function privacyPreferencesInFlightSize(): number {
  return PRIVACY_PREFERENCES_IN_FLIGHT.size;
}
