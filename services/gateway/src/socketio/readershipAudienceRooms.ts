import { ROOMS } from '@meeshy/shared/types/socketio-events';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

import { conversationAudienceRooms, loadLiveAudience } from './conversationAudienceRooms';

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
 * Élargir ne fuit pas : `readership` exclut par NOM DE ROOM, donc la room
 * personnelle d'un lecteur bloqué ou sous plancher sort de la MÊME diffusion —
 * `apply()` de l'adaptateur teste `except` pour CHAQUE room de l'union, et le
 * redis-adapter publie `rooms` ET `except`, si bien que la propriété tient en
 * multi-nœuds. Sur `message:translation`, où il n'y a pas d'`except`, l'adresse
 * n'est composée que sur le verdict `{kind:'room'}` — celui qui AFFIRME que la
 * room entière peut lire, donc qu'il n'y a personne à exclure.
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
  readonly prisma: Pick<PrismaClient, 'participant'>;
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
    await loadLiveAudience(prisma, conversationId, { onError }),
  );
}
