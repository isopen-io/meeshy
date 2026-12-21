/**
 * Les deux plafonds du registre des regards (#9047, #23700) et la file bornée des
 * ouvertures en attente d'authentification, partagés par
 * `ConversationViewingHandler` et par le registre des regards entre Sangs
 * (`conversationViewingBlood.ts`, #25217).
 */

/** Ouvertures retenues au plus par socket en attente d'authentification (#9047). */
export const MAX_PENDING_OPENINGS = 3;

/** Retient une ouverture reçue avant l'authentification : seules les dernières comptent. */
export const withPendingOpening = (pending: ReadonlySet<string> | undefined, conversationId: string): ReadonlySet<string> =>
  new Set([...[...(pending ?? [])].filter(id => id !== conversationId), conversationId].slice(-MAX_PENDING_OPENINGS));

/** Retire une ouverture en attente ; `undefined` quand il n'en reste aucune. */
export const withoutPendingOpening = (
  pending: ReadonlySet<string> | undefined,
  conversationId: string,
): ReadonlySet<string> | undefined => {
  const remaining = [...(pending ?? [])].filter(id => id !== conversationId);
  return remaining.length > 0 ? new Set(remaining) : undefined;
};

/**
 * **CONVERSATIONS QU'UNE SOCKET PEUT TENIR OUVERTES À LA FOIS** (#23700).
 *
 * Le registre n'avait AUCUN plafond, dans ni l'un ni l'autre de ses deux
 * exemplaires. Un client qui émet `viewing:start` et jamais `viewing:stop` —
 * version ancienne, plantage, défaut — accumulait jusqu'à 60 identifiants par
 * minute (`CONVERSATION_VIEWING`) pour toute la vie de sa socket. La part
 * MÉMOIRE de cette accumulation est antérieure à #23599 ; ce qui est NEUF est
 * que la liste, contrôlée par le client, est désormais sérialisée et publiée
 * sur le pub/sub Redis à chaque lecture de grappe touchant une room de cette
 * socket — mille identifiants de 24 hex font ~27 Ko par socket et par réponse.
 *
 * **3 est DÉRIVÉ de ce que les clients annoncent, pas emprunté à son voisin**
 * (bien que `MAX_PENDING_OPENINGS` vaille la même chose, pour une raison
 * voisine). Mesuré sur les deux clients qui émettent ce verbe :
 *
 * | client | ce qui annonce | combien à la fois |
 * |---|---|---|
 * | iOS | `ConversationViewingReporter.viewingConversationId`, un `String?` | **UNE** — les scènes multiples partagent le singleton |
 * | web | `holders`, alimenté par le seul `useConversationViewing` de `routes/thread.tsx` | **UNE**, DEUX le temps d'une transition de fil |
 *
 * Le nominal est donc 1, la transition 2, et le troisième cran est la marge.
 * Dépasser n'est pas une panne : l'éviction se RÉTRACTE (voir
 * `evictViewedBeyondCap`), donc un client légitime perdrait au pire un point
 * « ici » qu'un instantané rétablit.
 */
export const MAX_VIEWED_CONVERSATIONS = 3;
