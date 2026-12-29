package me.meeshy.sdk.model.navigation

/**
 * Comment on arrive dans une conversation (iOS `Router.showConversation`, dont la pile n'en porte jamais deux copies) :
 * si elle est déjà ouverte, on n'en ouvre pas une seconde, on rejoint le message dans l'écran ouvert (#26055, #26637).
 *
 * Pure : elle compare des routes RÉSOLUES, le routeur de [:app] applique la décision.
 */
public sealed interface ConversationArrival {
    /** Elle n'est ouverte nulle part : la conversation s'ouvre. */
    public data object Open : ConversationArrival

    /** C'est elle qu'on voit, et aucun message n'est visé : rien ne bouge. */
    public data object Stay : ConversationArrival

    /** C'est elle qu'on voit : elle défile jusqu'au message, même si c'est sur lui qu'elle avait été ouverte. */
    public data class LandOn(val messageId: String) : ConversationArrival

    /** Elle est ouverte sous un autre écran : ce qui la couvre s'en va, puis elle défile jusqu'au message s'il y en a un. */
    public data class ReturnTo(val messageId: String?) : ConversationArrival

    public companion object {
        /** [conversation] est la route de la conversation, sans message ; [stack] les écrans ouverts, le visible en dernier. */
        public fun decide(stack: List<String?>, conversation: String, messageId: String?): ConversationArrival {
            val target = messageId?.takeIf { it.isNotBlank() }
            val depth = stack.asReversed().indexOfFirst { it?.substringBefore('?') == conversation }
            return when {
                depth < 0 -> Open
                depth > 0 -> ReturnTo(target)
                target == null -> Stay
                else -> LandOn(target)
            }
        }
    }
}
