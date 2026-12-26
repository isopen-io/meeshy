package me.meeshy.sdk.model.navigation

/**
 * Comment on arrive dans une conversation (iOS `Router.showConversation`, dont la pile n'en porte jamais deux copies) :
 * si c'est elle qu'on voit, on n'en ouvre pas une seconde, on rejoint le message dans l'écran ouvert (#26055).
 *
 * Pure : elle compare des routes RÉSOLUES, le routeur de [:app] applique la décision.
 */
public sealed interface ConversationArrival {
    /** Une autre page est visible : la conversation s'ouvre. */
    public data object Open : ConversationArrival

    /** C'est elle qu'on voit, et aucun message n'est visé : rien ne bouge. */
    public data object Stay : ConversationArrival

    /** C'est elle qu'on voit : elle défile jusqu'au message, même si c'est sur lui qu'elle avait été ouverte. */
    public data class LandOn(val messageId: String) : ConversationArrival

    public companion object {
        /** [conversation] est la route de la conversation, sans message ; [current] celle de l'écran visible. */
        public fun decide(current: String?, conversation: String, messageId: String?): ConversationArrival = when {
            current?.substringBefore('?') != conversation -> Open
            messageId.isNullOrBlank() -> Stay
            else -> LandOn(messageId)
        }
    }
}
