/**
 * RÉPONDRE MET FIN À L'ÉPIAGE (#26258) — un message, une pièce jointe ou une
 * réaction disent « j'y suis » ; défiler, écouter un vocal ou ouvrir une image
 * ne le disent pas (`PeekReadLaw`, iOS). Les gestes qui comptent le déclarent
 * ici, l'aperçu de CETTE conversation l'entend : hors d'un aperçu, personne
 * n'écoute.
 */
type Engaged = (conversationId: string) => void;

const listeners = new Set<Engaged>();

export function noteConversationEngaged(conversationId: string): void {
  for (const listener of [...listeners]) listener(conversationId);
}

export function onConversationEngaged(listener: Engaged): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
