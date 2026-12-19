import { ROOMS } from '@meeshy/shared/types/socketio-events';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

import { conversationAudienceRooms, loadAdmittedAudience } from './conversationAudienceRooms';

/**
 * Ce que la composition d'audience rend : l'ADRESSE, et les lecteurs à TAIRE
 * (#20855, audit adversarial).
 *
 * Les deux voyagent ensemble parce qu'elles sortent d'une seule lecture et
 * qu'elles ferment deux sorties différentes de la MÊME charge : l'adresse dit
 * où ça part, `blocked` dit qui doit en sortir — de la room de conversation
 * (par `except`, car elle est TOUJOURS amorcée) comme de la file hors ligne
 * (par clé, son entrée vivant 48 h). Rendre l'adresse seule laissait l'invité
 * au lien échu recevoir le texte dès qu'il avait le fil OUVERT, c'est-à-dire
 * dans le cas le plus probable.
 *
 * `blocked` est l'UNION du lectorat et des non-admis, faite ICI et non aux
 * trois sites : la première rédaction la recopiait, et c'est ce que ce module
 * existe pour empêcher.
 */
export type ReadershipAudience = {
  readonly rooms: string | readonly string[];
  readonly blocked: ReadonlySet<string>;
  /**
   * La lecture d'audience a-t-elle TOUT vu ? (#20857, audit adversarial.)
   *
   * **Les deux moitiés ne se dégradent PAS dans le même sens, et c'est
   * exactement ce que `translationReaders` dit de son propre complément** : une
   * `rooms` tronquée perd une remise ; un `blocked` tronqué **ouvre une porte**,
   * puisque c'est un COMPLÉMENT (les non-admis) — chaque ligne non vue est une
   * personne qu'on cesse d'exclure.
   *
   * C'est un FAIT, pas un verdict : cette unité ne décide pas à la place de ses
   * appelants. `flooredAudience` se TAIT dessus (sa doctrine le dit déjà pour
   * `'unknown'`) ; les trois transports d'ÉDITION gardent leur comportement, et
   * l'arbitrage leur appartient — il est suivi par **#20925**.
   */
  readonly complete: boolean;
};

/**
 * L'ADRESSE de la branche de ROOM d'une sortie gardée par la loi `readership`
 * — composée UNE fois (#20824, généralisée par #20846).
 *
 * **Elle ne s'appelle plus `editedAudienceRooms`, et le nom était faux avant de
 * l'être.** Rien ici n'est propre à l'édition : c'est la dérivation d'audience
 * de la loi `translationReaders`, et le second site qui en a eu besoin a été
 * `message:translation` — l'événement d'à côté, qui ne se cherche pas sous
 * « edited ». Même défaut de nom que la loi elle-même, qui a cessé de s'appeler
 * `editReadership` pour la même raison (#18613) : **un nom qui désigne un seul
 * appelant rend la règle invisible depuis les autres.**
 *
 * `message:edited` et la branche nominale de `message:translation` partaient
 * toutes deux à `ROOMS.conversation(id)` seule. Depuis #20711 un
 * lecteur qui regarde la LISTE sans avoir ouvert le fil n'est plus dans cette
 * room : sa ligne d'aperçu gardait le texte d'avant l'édition jusqu'à une
 * relecture REST, et la file hors ligne ne le rattrape pas (elle saute les
 * comptes connectés). **Nommer une room n'est plus l'atteindre.**
 *
 * Élargir ne fuit pas vers un lecteur que `readership` retire : `apply()` de
 * l'adaptateur soustrait par **id de SOCKET** sur l'union des rooms de `to()`
 * (`computeExceptSids`, puis `if (ids.has(id) || except.has(id)) continue`),
 * donc nommer la room personnelle d'un lecteur bloqué ou sous plancher
 * n'annule pas son exclusion ; et `ids.add(id)` garantit UNE remise par
 * socket. Le redis-adapter publie `rooms` ET `except` et chaque nœud rejoue ce
 * même `apply` local, si bien que la propriété tient en multi-nœuds (mesuré
 * sur un `redis-server` réel à deux instances).
 *
 * **Mais `readership` n'est pas la seule loi qui retire, et c'est #20868.**
 * Elle ne porte PAS l'échéance d'un lien de partage sur cette branche : la
 * première rédaction de ce module composait son audience avec
 * `loadLiveAudience` (`PARTICIPATION_VIVANTE` — actif, jamais banni), si bien
 * qu'un porteur de lien ÉCHU était explicitement adressé, **sans borne de
 * temps**, pour un message que `GET …/messages` lui refuse par cette exacte
 * loi. L'audience passe donc par `loadAdmittedAudience`, dont le doc-comment
 * porte la mesure des trois termes faux qui avaient servi à borner l'écart.
 *
 * > **« Élargir ne fuit pas » est une affirmation par LOI, jamais en bloc.**
 * > Elle était vraie de `sealed` et de `blocked`, et muette sur une troisième
 * > loi que ce fichier ne nommait pas — celle dont l'autre branche de la MÊME
 * > unité (`translationReaders`, chemin `readers`) tient compte depuis
 * > toujours.
 *
 * ─── Pourquoi un module, et pas quatre blocs ────────────────────────────────
 *
 * Les TROIS transports d'édition (`broadcastMessageMutation`, le chemin socket
 * de `MessageHandler`, `deliverCallSummaryEdit`) composaient chacun leur
 * audience, par quinze lignes identiques à la raison près — « une règle retapée
 * à chaque site est une règle qu'un site finira par ne pas avoir », ce que le
 * dépôt a déjà payé sur le plancher de lecture (#19299, SIX copies, deux
 * fausses). Un quatrième transport reçoit désormais la règle, pas sa recette.
 *
 * ─── Ce que la LAZINESS garantit, et pourquoi elle vit ICI ──────────────────
 *
 * La lecture d'audience ne se paie QUE si la branche de room va servir
 * (`roomBranchServes`), et les appelants en décident pour deux raisons
 * différentes : un plan par lecteur gouverne l'émission (le message porte une
 * pièce dont la lecture se décide lecteur par lecteur), ou la loi a rendu un
 * verdict RESTREINT qui porte déjà ses propres adresses. Dans les deux cas
 * l'adresse rendue n'est JAMAIS lue par l'émetteur : la lecture serait une
 * dépense pure, et c'est précisément sur ces chemins qu'on paie déjà le plus
 * (un plan signé, ou trois lectures bornées). Mesuré par l'audit adversarial
 * de #20824, qui a trouvé les trois sites la payant pour rien. Posée dans le
 * module, la garde ne peut plus être oubliée par un site.
 */
export async function readershipAudienceRooms(params: {
  readonly prisma: Pick<PrismaClient, 'participant' | 'conversationShareLink'>;
  readonly conversationId: string;
  /**
   * La branche de room va-t-elle SERVIR ?
   *
   * `false` ⇒ l'adresse rendue est INERTE (la room de conversation, pour que le
   * type reste total sans jamais mentir sur ce qui a été lu) et **aucune
   * lecture n'est faite**. Le paramètre est POSITIF par décision (#20846) : les
   * quatre appelants en décident pour deux raisons différentes — un plan par
   * lecteur gouverne l'émission (les trois transports d'édition), ou la loi a
   * rendu un verdict RESTREINT qui porte déjà ses propres adresses (la
   * remise de traduction). **Un paramètre qui nomme la CAUSE d'un seul
   * appelant ne se partage pas ; un booléen qui dit la CONSÉQUENCE, oui.** Et
   * il échoue du bon côté : l'oublier fait servir la room seule, soit le défaut
   * que ce module existe pour fermer, donc visible à ses témoins.
   */
  readonly roomBranchServes: boolean;
  readonly onError: (error: unknown) => void;
  /** Les lecteurs que le LECTORAT tait déjà (`blockedReaderKeys`). */
  readonly readerBlocked: ReadonlySet<string>;
  /** L'horloge de l'échéance des liens. La production ne la passe jamais. */
  readonly now?: Date;
}): Promise<ReadershipAudience> {
  const { prisma, conversationId, roomBranchServes, readerBlocked, onError } = params;
  // Inerte, et SANS exclusion neuve : la branche par lecteur n'adresse aucune
  // room commune, donc il n'y a rien à retirer d'une diffusion qui n'a pas lieu
  // — chaque cible y est jugée une par une par le plan.
  if (!roomBranchServes) {
    return { rooms: ROOMS.conversation(conversationId), blocked: readerBlocked, complete: true };
  }
  const audience = await loadAdmittedAudience(prisma, conversationId, { onError, ...(params.now ? { now: params.now } : {}) });
  return {
    rooms: conversationAudienceRooms(conversationId, audience),
    blocked:
      audience.excludedKeys.size === 0
        ? readerBlocked
        : new Set([...readerBlocked, ...audience.excludedKeys]),
    complete: audience.complete,
  };
}
