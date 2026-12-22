package me.meeshy.sdk.model.call

/** Ce que l'appareil laisse faire à la notification d'un appel entrant, et ce que l'app doit en dire. */
enum class IncomingCallFullScreenOutcome {
    /** Plein écran téléphone verrouillé : rien à dire. */
    FullScreen,

    /** Droit retiré : l'appel sonne en notification (Répondre / Refuser), et l'app invite à l'accorder. */
    NotificationAndInvite,

    /** Droit retiré, invitation déjà faite : l'appel sonne en notification, sans seconde invitation. */
    NotificationOnly,
}

/**
 * Loi pure : depuis Android 14 (API 34), `USE_FULL_SCREEN_INTENT` est un droit que l'utilisateur peut retirer ;
 * sans lui, l'appel n'arrive qu'en notification. Il sonne quand même (canal d'appel inchangé, boutons Répondre et
 * Refuser) et l'app invite UNE fois — jamais à chaque appel — à rétablir le droit. Avant l'API 34 le droit est
 * accordé à l'installation : aucune question.
 */
object IncomingCallFullScreenLaw {
    const val PERMISSION_REVOCABLE_FROM_API: Int = 34

    fun decide(
        sdkInt: Int,
        canUseFullScreenIntent: Boolean,
        invitationAlreadyMade: Boolean,
    ): IncomingCallFullScreenOutcome = when {
        sdkInt < PERMISSION_REVOCABLE_FROM_API -> IncomingCallFullScreenOutcome.FullScreen
        canUseFullScreenIntent -> IncomingCallFullScreenOutcome.FullScreen
        invitationAlreadyMade -> IncomingCallFullScreenOutcome.NotificationOnly
        else -> IncomingCallFullScreenOutcome.NotificationAndInvite
    }
}
