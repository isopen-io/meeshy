package me.meeshy.sdk.model.onboarding

/**
 * Combien attendre avant la prochaine relecture de l'état serveur, quand une carte l'attend (adresse vérifiée, story
 * publiée) : 5, 10, 20 puis 30 s (#26657). La suite repart du début au retour sur l'écran et au renvoi du courriel, les
 * deux moments où la réponse est proche ; le reste du temps elle ne sert que l'adresse vérifiée sur un autre appareil.
 */
public object VerificationWatchCadence {
    private val STEPS_MILLIS: List<Long> = listOf(5_000L, 10_000L, 20_000L, 30_000L)

    /** [readings] : les relectures déjà faites depuis le dernier départ de la suite. */
    public fun delayMillis(readings: Int): Long = STEPS_MILLIS[readings.coerceIn(0, STEPS_MILLIS.lastIndex)]
}
