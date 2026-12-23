package me.meeshy.sdk.model

/**
 * Marque les réactions qui doivent jouer l'entrée en « comète » à leur prochain rendu (iOS
 * `ReactionAnimationGate`). Alimentée UNIQUEMENT par un vrai évènement « réaction ajoutée » — la
 * bascule locale ET `reaction:added` — jamais par un chargement de liste ni par le recyclage d'une
 * cellule : la nouveauté est un évènement du modèle, pas de la vue. Une clé expire après [window]
 * (la durée de la comète) pour qu'un défilement ultérieur la rende à l'état final.
 */
public class ReactionAnimationGate(private val nowMillis: () -> Long = System::currentTimeMillis) {
    private class Mark(val expiry: Long, val impact: Long)

    private val marks = HashMap<String, Mark>()
    private var sequence = 0L

    /** Enregistre une réaction réellement nouvelle ; purge au passage les entrées expirées. */
    @Synchronized
    public fun markAdded(messageId: String, emoji: String) {
        val now = nowMillis()
        marks.values.removeAll { it.expiry <= now }
        sequence += 1
        marks[key(messageId, emoji)] = Mark(expiry = now + WINDOW_MILLIS, impact = sequence)
    }

    /** Vrai seulement dans la fenêtre qui suit un [markAdded]. */
    @Synchronized
    public fun shouldAnimate(messageId: String, emoji: String): Boolean = impact(messageId, emoji) != null

    /**
     * Le NUMÉRO du dernier vrai ajout dans la fenêtre, `null` hors d'elle (iOS `impact`, #25456). Deux ajouts de
     * suite du même emoji rendent deux numéros : une pastille déjà posée tremble aussi au second.
     */
    @Synchronized
    public fun impact(messageId: String, emoji: String): Long? =
        marks[key(messageId, emoji)]?.takeIf { it.expiry > nowMillis() }?.impact

    private fun key(messageId: String, emoji: String): String = "$messageId\u001F$emoji"

    public companion object {
        /** Doit couvrir la durée de la comète (iOS : 1,3 s). */
        public const val WINDOW_MILLIS: Long = 1_300L

        /** Le portail du processus, partagé par le contrôleur de l'écran et la bande des bulles. */
        public val Shared: ReactionAnimationGate = ReactionAnimationGate()
    }
}
