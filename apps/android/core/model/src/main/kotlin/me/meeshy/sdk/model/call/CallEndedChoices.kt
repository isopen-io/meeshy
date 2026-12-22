package me.meeshy.sdk.model.call

/** Une pilule de la rangée de fin d'appel. */
enum class CallEndedChoice { Retry, LeaveMessage, Close }

/**
 * Ce que la rangée de fin d'appel propose (#24222, iOS `CallEndedChoices.resolve`) : l'action utile à gauche, « Fermer »
 * toujours à droite. La messagerie prime sur « Réessayer » — jamais trois actions ensemble ; un échec passager sans
 * messagerie offre « Réessayer » ; une fin ordinaire ne propose rien, l'écran se retire seul.
 */
object CallEndedChoices {
    fun resolve(canRetry: Boolean, offersVoicemail: Boolean): List<CallEndedChoice> = when {
        offersVoicemail -> listOf(CallEndedChoice.LeaveMessage, CallEndedChoice.Close)
        canRetry -> listOf(CallEndedChoice.Retry, CallEndedChoice.Close)
        else -> emptyList()
    }
}
