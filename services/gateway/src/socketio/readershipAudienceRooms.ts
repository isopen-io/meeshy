import { ROOMS } from '@meeshy/shared/types/socketio-events';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

import { conversationAudienceRooms, loadAdmittedAudience } from './conversationAudienceRooms';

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
 * toutes deux à `ROOMS.conversation(id)` seule. Depuis #20711 un lecteur qui
 * regarde la LISTE sans avoir ouvert le fil n'est plus dans cette room : sa
 * ligne d'aperçu gardait le texte d'avant l'édition — ou la langue de
 * l'expéditeur — jusqu'à une relecture REST, et la file hors ligne ne le
 * rattrape pas (elle saute les comptes connectés). **Nommer une room n'est plus
 * l'atteindre.**
 *
 * ─── « Élargir ne fuit pas » est une affirmation par LOI, jamais en bloc ────
 *
 * **Vers un lecteur que `readership` RETIRE**, l'édition ne fuit pas : `apply()`
 * de l'adaptateur soustrait par **id de SOCKET** sur l'union des rooms de
 * `to()` (`computeExceptSids`, puis `if (ids.has(id) || except.has(id))
 * continue`), donc nommer la room personnelle d'un lecteur bloqué ou sous
 * plancher n'annule pas son exclusion ; et `ids.add(id)` garantit UNE remise par
 * socket. Le redis-adapter publie `rooms` ET `except` et chaque nœud rejoue ce
 * même `apply` local, si bien que la propriété tient en multi-nœuds (mesuré sur
 * un `redis-server` réel à deux instances).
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
 * > Elle était vraie de `sealed` et de `blocked`, et muette sur une troisième
 * > loi que ce fichier ne nommait pas — celle dont l'autre branche de la MÊME
 * > unité (`translationReaders`, chemin `readers`) tient compte depuis
 * > toujours.
 *
 * **Sur `message:translation`, où il n'y a aucun `except`, l'argument est
 * entièrement différent, et il n'est pas déductif** (#20846, audit
 * adversarial). Ne pas écrire « le verdict `{kind:'room'}` affirme que la room
 * entière peut lire » : il n'affirme QUE l'absence de plancher d'historique.
 * Ce qui rend l'élargissement sûr est une MESURE — **la loi d'appartenance de
 * `conversation:<id>` EST `PARTICIPATION_VIVANTE`**, et les six sites
 * d'éviction y coïncident (détail sur le site d'appel, dans
 * `deliverTextTranslation`). `loadAdmittedAudience` ferme en prime, pour les
 * DEUX familles, l'asymétrie du lien échu que #20846 avait dû nommer comme une
 * propriété de `guestLinkWatch` plutôt que du site.
 *
 * ─── Pourquoi un module, et pas quatre blocs ────────────────────────────────
 *
 * Les TROIS transports d'édition (`broadcastMessageMutation`, le chemin socket
 * de `MessageHandler`, `deliverCallSummaryEdit`) composaient chacun leur
 * audience, par quinze lignes identiques à la raison près — « une règle retapée
 * à chaque site est une règle qu'un site finira par ne pas avoir », ce que le
 * dépôt a déjà payé sur le plancher de lecture (#19299, SIX copies, deux
 * fausses). La remise de traduction est le quatrième appelant, et elle reçoit
 * la règle, pas sa recette.
 *
 * ─── Ce que la LAZINESS garantit, et pourquoi elle vit ICI ──────────────────
 *
 * La lecture d'audience ne se paie QUE si la branche de room va servir. Les
 * quatre appelants en décident pour deux raisons différentes — un plan par
 * lecteur gouverne l'émission (l'édition d'un message dont une pièce se décide
 * lecteur par lecteur), ou la loi a rendu un verdict RESTREINT qui porte déjà
 * ses propres adresses (la traduction). Dans les deux cas l'adresse rendue
 * n'est jamais lue par l'émetteur : la lecture serait une dépense pure, et
 * c'est précisément sur ces chemins qu'on paie déjà le plus (un plan signé,
 * ou trois lectures bornées). Mesuré par l'audit adversarial de #20824, qui a
 * trouvé les trois sites la payant pour rien. Posée dans le module, la garde ne
 * peut plus être oubliée par un site.
 */
export async function readershipAudienceRooms(params: {
  readonly prisma: Pick<PrismaClient, 'participant' | 'conversationShareLink'>;
  readonly conversationId: string;
  /**
   * La branche de room va-t-elle SERVIR ?
   *
   * `false` ⇒ l'adresse rendue est INERTE (la room de conversation, pour que le
   * type reste total sans jamais mentir sur ce qui a été lu) et **aucune
   * lecture n'est faite**. Le paramètre est POSITIF par décision : un appelant
   * qui l'oublierait sous une forme négative paierait la lecture pour rien —
   * ici, l'oublier fait servir la room seule, ce qui est le défaut que ce
   * module existe pour fermer, donc visible à ses témoins.
   */
  readonly roomBranchServes: boolean;
  readonly onError: (error: unknown) => void;
}): Promise<string | string[]> {
  const { prisma, conversationId, roomBranchServes, onError } = params;
  if (!roomBranchServes) return ROOMS.conversation(conversationId);
  return conversationAudienceRooms(
    conversationId,
    await loadAdmittedAudience(prisma, conversationId, { onError }),
  );
}
