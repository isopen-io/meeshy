import { ROOMS } from '@meeshy/shared/types/socketio-events';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

import { conversationAudienceRooms, loadLiveAudience } from './conversationAudienceRooms';

/**
 * L'ADRESSE de la branche de ROOM d'une édition — composée UNE fois (#20824).
 *
 * `message:edited` partait à `ROOMS.conversation(id)` seule. Depuis #20711 un
 * lecteur qui regarde la LISTE sans avoir ouvert le fil n'est plus dans cette
 * room : sa ligne d'aperçu gardait le texte d'avant l'édition jusqu'à une
 * relecture REST, et la file hors ligne ne le rattrape pas (elle saute les
 * comptes connectés). **Nommer une room n'est plus l'atteindre.**
 *
 * Élargir ne fuit pas : `readership` exclut par NOM DE ROOM, donc la room
 * personnelle d'un lecteur bloqué ou sous plancher sort de la MÊME diffusion —
 * `apply()` de l'adaptateur teste `except` pour CHAQUE room de l'union, et le
 * redis-adapter publie `rooms` ET `except`, si bien que la propriété tient en
 * multi-nœuds.
 *
 * ─── Pourquoi un module, et pas trois blocs ─────────────────────────────────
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
 * La lecture d'audience ne se paie QUE si la branche de room va servir. Quand
 * un plan par lecteur gouverne (`perReaderPlan !== null` — le message porte une
 * pièce dont la lecture se décide lecteur par lecteur), `audienceRooms` n'est
 * JAMAIS lu par l'émetteur : la lecture serait une dépense pure, et c'est
 * précisément sur ces messages que le plan coûte déjà le plus. Mesuré par
 * l'audit adversarial de #20824, qui a trouvé les trois sites la payant pour
 * rien. Posée dans le module, la garde ne peut plus être oubliée par un site.
 */
export async function editedAudienceRooms(params: {
  readonly prisma: Pick<PrismaClient, 'participant'>;
  readonly conversationId: string;
  /**
   * Le plan par lecteur de CETTE édition. Non nul ⇒ la branche de room ne
   * servira pas, et l'adresse rendue est INERTE (la room de conversation, pour
   * que le type reste total sans jamais mentir sur ce qui a été lu).
   */
  readonly perReaderPlan: unknown | null;
  readonly onError: (error: unknown) => void;
}): Promise<string | readonly string[]> {
  const { prisma, conversationId, perReaderPlan, onError } = params;
  if (perReaderPlan !== null) return ROOMS.conversation(conversationId);
  return conversationAudienceRooms(
    conversationId,
    await loadLiveAudience(prisma, conversationId, { onError }),
  );
}
