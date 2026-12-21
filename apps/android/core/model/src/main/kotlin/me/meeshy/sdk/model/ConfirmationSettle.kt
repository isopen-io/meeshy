package me.meeshy.sdk.model

/**
 * Le temps qu'une confirmation de succès reste sur le bouton touché avant que sa fiche se ferme :
 * le résultat se lit à côté du geste, puis la fiche s'en va. Sous « réduire les animations », aucune attente.
 */
object ConfirmationSettle {
    const val SUCCESS_HOLD_MILLIS: Long = 900L

    fun dismissDelayMillis(reduceMotion: Boolean): Long = if (reduceMotion) 0L else SUCCESS_HOLD_MILLIS

    fun acceptsTap(confirmed: Boolean): Boolean = !confirmed
}
