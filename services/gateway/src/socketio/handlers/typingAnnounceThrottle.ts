/**
 * L'ÉTRANGLEMENT DE L'ANNONCE DE FRAPPE (#23991).
 *
 * Extrait de `StatusHandler` par le budget de taille, et par responsabilité :
 * le handler garde les VERBES, l'audience, l'identité et le suivi par socket ;
 * cette unité ne répond qu'à une question, « faut-il ANNONCER cette frappe, ou
 * la fenêtre en cours la coalesce-t-elle ? ».
 *
 * ─── LA CLÉ EST `(compte, conversation)`, ET CE N'EST PAS UN DÉTAIL ─────────
 *
 * Elle décide ce qu'un témoin peut OBSERVER, et c'est pourquoi elle est écrite
 * ici plutôt que déduite du code : de deux sockets du MÊME compte frappant la
 * MÊME conversation, **une seule émet**, et laquelle dépend de l'ordre des
 * microtasks. Mesuré en écrivant les témoins d'ordre de #23990, où un témoin
 * « deux sockets ne s'attendent pas » posé sur cette forme rendait un tableau
 * VIDE pour l'une des deux — sans que la file des verbes y soit pour rien.
 *
 * Un témoin qui a besoin de voir DEUX annonces prend donc deux conversations,
 * ou deux comptes ; jamais deux sockets d'un même compte dans un même fil.
 *
 * ─── LA FENÊTRE SE ROUVRE À LA RÉTRACTATION ────────────────────────────────
 *
 * {@link TypingAnnounceThrottle.forget} est appelée par la rétractation, et sa
 * raison est produit, pas technique : une rétractation TERMINE la salve, donc
 * le `typing:start` suivant est une salve NEUVE et ne doit pas être avalé par
 * la fenêtre de coalescence. Les deux chemins qui en dépendent sont le plus
 * fréquents du composeur — « envoyer un message puis taper le suivant »
 * (start → stop → start) et « quitter le fil, y revenir, taper ».
 *
 * ─── DEUX DÉCLENCHEURS D'ÉVICTION, ET AUCUN NE SUBSUME L'AUTRE ─────────────
 *
 * {@link TypingAnnounceThrottle.evictStale} est appelée par la minuterie de
 * ménage du handler — qui reste CHEZ LUI, parce qu'elle sert aussi le cache
 * d'identité : la déplacer ici ferait de l'étranglement le propriétaire de
 * l'éviction d'un cache dont il ne sait rien (la table de l'issue #23991
 * l'annonçait déménagée ; mesuré, c'eût été lui donner une responsabilité
 * étrangère). Et {@link TypingAnnounceThrottle.admits} évince de lui-même
 * au-delà de {@link TYPING_THROTTLE_CLEANUP_SIZE} : c'est ce second
 * déclencheur, et lui seul, qui borne la carte ENTRE deux tics.
 */

/** La fenêtre de coalescence d'une annonce de frappe. */
export const TYPING_THROTTLE_MS = 2_000;
/** Au-delà de quel âge une fenêtre ne dit plus rien de personne. */
export const TYPING_THROTTLE_TTL_MS = 30_000;
/** La taille au-delà de laquelle une écriture évince avant d'écrire. */
export const TYPING_THROTTLE_CLEANUP_SIZE = 1_000;

const windowKey = (userId: string, conversationId: string): string => `${userId}:${conversationId}`;

export class TypingAnnounceThrottle {
  private readonly windows = new Map<string, number>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  /**
   * `true` ⇒ annoncer, et la fenêtre est ARMÉE par cet appel. `false` ⇒ la
   * fenêtre en cours coalesce cette frappe.
   *
   * La question et son effet sont le MÊME geste, à dessein : les séparer
   * rendrait possible de demander sans armer, donc deux annonces dans la même
   * fenêtre — et c'est précisément ce que l'étranglement existe pour empêcher.
   */
  admits(userId: string, conversationId: string): boolean {
    const key = windowKey(userId, conversationId);
    const now = this.now();
    if (now - (this.windows.get(key) ?? 0) < TYPING_THROTTLE_MS) return false;
    this.windows.set(key, now);
    if (this.windows.size > TYPING_THROTTLE_CLEANUP_SIZE) this.evictStale();
    return true;
  }

  /** La rétractation ROUVRE la fenêtre — voir l'en-tête. */
  forget(userId: string, conversationId: string): void {
    this.windows.delete(windowKey(userId, conversationId));
  }

  /** Toutes les fenêtres d'un compte — un changement qui périme son identité. */
  forgetUser(userId: string): void {
    for (const key of this.windows.keys()) {
      if (key.startsWith(`${userId}:`)) this.windows.delete(key);
    }
  }

  /**
   * Les clés dont la fenêtre est ARMÉE — pour les témoins, jamais pour décider.
   *
   * Même rôle que `SerialQueue.pendingKeys` : la carte reste privée, et ce que
   * l'extraction retire aux témoins, elle le leur rend par une lecture nommée
   * plutôt que par un `(handler as any).typingThrottleMap` — lequel ne rougit
   * pas le jour où le champ change de nom, il rend `undefined`.
   */
  armedKeys(): readonly string[] {
    return [...this.windows.keys()];
  }

  /** Quand la fenêtre de cette clé a été armée — pour les témoins. */
  armedAt(userId: string, conversationId: string): number | undefined {
    return this.windows.get(windowKey(userId, conversationId));
  }

  /** Rouvre TOUTES les fenêtres — isolation de témoin, jamais un geste de production. */
  forgetAll(): void {
    this.windows.clear();
  }

  /** Les fenêtres qui ne disent plus rien de personne. */
  evictStale(): void {
    const stale = this.now() - TYPING_THROTTLE_TTL_MS;
    for (const [key, armedAt] of this.windows) {
      if (armedAt < stale) this.windows.delete(key);
    }
  }
}
