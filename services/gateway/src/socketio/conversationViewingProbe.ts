/**
 * « Ce lecteur a-t-il UNE de ces conversations ouverte au premier plan ? » (#8892, #14147) —
 * la question que `ConversationViewingHandler` sait répondre, posée par qui n'a pas le
 * handler sous la main (le relais de la batterie : « en conversation » commence par l'écran
 * ouvert).
 *
 * **La question est PLURIELLE, et asynchrone depuis #23599.** Ses deux formes
 * sont des conséquences du même fait : le registre des regards n'est plus
 * local au nœud, il se lit sur la grappe.
 *
 * - **PLURIELLE** parce que son unique appelant — `batteryContextReaderOf` —
 *   demande « ce lecteur regarde-t-il l'un des tête-à-tête qu'il partage avec
 *   l'émetteur ? ». Posée conversation par conversation, elle coûterait une
 *   lecture de grappe par identifiant pour un savoir que la MÊME lecture
 *   rend d'un coup : les appareils d'un compte, et ce que chacun tient ouvert.
 * - **ASYNCHRONE** parce qu'aucune lecture de grappe n'est synchrone. Elle
 *   NE REJETTE PAS : une lecture tombée ou trop lente répond `false`, jamais
 *   une levée — ses appelants sont des chemins de notification, et un contexte
 *   appauvri s'y rattrape là où une levée emporterait les deux autres signaux.
 *
 * Sans handler enregistré, la réponse est `false` : le contexte se rabat sur
 * les deux autres signaux (échange récent, réponse attendue), jamais sur une
 * supposition.
 */
export type ConversationViewingProbe = (userId: string, conversationIds: readonly string[]) => Promise<boolean>;

let probe: ConversationViewingProbe = async () => false;

export function setConversationViewingProbe(next: ConversationViewingProbe): void {
  probe = next;
}

export function isViewingAnyConversation(userId: string, conversationIds: readonly string[]): Promise<boolean> {
  return probe(userId, conversationIds);
}
