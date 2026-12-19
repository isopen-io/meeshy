import type { ReactionUpdateEventData } from '@meeshy/shared/types/socketio-events';

/**
 * Ce que la loi emprunte au service — déclaré STRUCTURELLEMENT pour que les
 * cinq appelants passent leur propre instance (routes REST, handler socket,
 * manager, chemin d'appel) sans qu'aucun ait à importer la classe.
 */
export interface ReactionUpdateEventReader {
  createUpdateEvent(
    messageId: string,
    emoji: string,
    action: 'add' | 'remove',
    participantId: string,
    conversationId: string,
    userId: string,
  ): Promise<ReactionUpdateEventData>;
}

export type ReactionUpdateEventParams = {
  readonly reactions: ReactionUpdateEventReader;
  readonly messageId: string;
  readonly emoji: string;
  readonly action: 'add' | 'remove';
  readonly participantId: string;
  readonly conversationId: string;
  readonly userId: string;
  /** Le journal de l'appelant : la panne se dit chez lui, elle ne se tait pas ici. */
  readonly onError: (error: unknown) => void;
};

/**
 * **L'agrégation, ou RIEN — et « rien » est un état DÉCLARÉ du contrat**
 * (`ReactionUpdateEvent.aggregation`, #21061).
 *
 * La réaction est COMMISE en base avant ce point ; l'agrégation est une LECTURE
 * de plus, qui peut tomber après le commit. Quand elle tombe, l'événement part
 * **sans son champ `aggregation`**, et les deux sorties partent avec lui : la
 * diffusion de room et l'entrée de file hors ligne. L'asymétrie qui le
 * justifie : la diffusion est légitimement best-effort (les pairs EN LIGNE se
 * réconcilient au prochain `reaction:sync`), tandis que l'entrée de file est le
 * SEUL canal d'un absent, et rien ne la rejoue.
 *
 * **Aucune agrégation de substitution n'est fabriquée.** `{ count: 0 }` comme
 * `participantIds: []` sont des AFFIRMATIONS, pas des silences, et la seconde
 * DÉTRUIT : iOS cale le nombre de lignes d'un emoji sur l'agrégat servi
 * (`ReactionLedger.calibrated`), si bien qu'une liste vide mais NON NULLE élague
 * toutes les lignes attribuées à autrui. L'absence du champ est au contraire
 * l'état que les trois clients déclarent déjà.
 *
 * ## Pourquoi cette unité est PARTAGÉE, et ce que coûtait son absence (#21086)
 *
 * #21061 avait posé la loi chez UN émetteur sur cinq — le handler socket.
 * Les quatre autres appellent la même lecture avant la même sortie :
 * `POST /reactions`, `DELETE /reactions/:messageId/:emoji`, la réaction d'AGENT
 * (`MeeshySocketIOManager`) et l'emoji posé pendant un appel
 * (`callReactionOnBubble`).
 *
 * Sur les deux routes REST — « le transport PRIMAIRE des réactions sur iOS »,
 * comme leur propre commentaire le dit — la panne était pire qu'une perte,
 * parce que la lecture non gardée vit dans le grand `try` de la route :
 *
 * 1. `addReaction` a COMMIS la réaction ;
 * 2. la lecture tombe ⇒ `sendInternalError` ⇒ **500 pour une écriture réussie** ;
 * 3. ni diffusion, ni entrée de file ;
 * 4. le client rejoue ⇒ `unchanged` (ou, au retrait, « already absent ») ⇒ la
 *    route répond 200 **avant** toute diffusion.
 *
 * **L'idempotence, bonne propriété, est ce qui rend alors la perte définitive** :
 * le second passage n'a plus rien à annoncer. La réaction reste en base et
 * n'atteint jamais personne ; au retrait, les pairs continuent d'afficher une
 * réaction qui n'existe plus.
 *
 * > **Un lot qui rend une lecture récupérable doit énumérer TOUS les émetteurs
 * > du même événement** (`services/gateway/CLAUDE.md`, § « Un champ que le
 * > client lit AUTORITATIVEMENT »). Le correctif vit ici UNE fois, et non cinq
 * > fois chez les appelants : à cinq, le sixième émetteur s'écrirait sans la
 * > loi — ce qui est exactement ce qui s'est passé entre #21061 et #21086.
 *
 * Cliquet : `socketio/__tests__/reaction-update-event-guarded-sweep.ts`, qui
 * tient à VIDE l'inventaire des appels de production à `createUpdateEvent`
 * posés hors de cette unité.
 */
export async function reactionUpdateEventBestEffort(
  params: ReactionUpdateEventParams,
): Promise<ReactionUpdateEventData> {
  const { reactions, messageId, emoji, action, participantId, conversationId, userId, onError } = params;
  try {
    return await reactions.createUpdateEvent(messageId, emoji, action, participantId, conversationId, userId);
  } catch (error: unknown) {
    onError(error);
    return { messageId, conversationId, participantId, userId, emoji, action, timestamp: new Date() };
  }
}
