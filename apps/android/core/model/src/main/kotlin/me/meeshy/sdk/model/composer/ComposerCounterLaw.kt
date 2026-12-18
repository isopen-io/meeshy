package me.meeshy.sdk.model.composer

/** Ce que le compteur dit au verre : ce qui RESTE avant la limite (loi 13, #22490), négatif au-delà. */
public sealed interface ComposerCounterState {
    public data object Hidden : ComposerCounterState
    public data class Visible(val label: String, val overLimit: Boolean) : ComposerCounterState
}

/**
 * La loi du compteur : absent sans limite, visible à 50 caractères de la limite, il compte ce qui reste.
 * Dépasser ne tronque ni ne refuse rien : le compteur passe en négatif (couleur d'erreur) et seul l'envoi s'éteint.
 */
public object ComposerCounterLaw {
    public const val SHOW_WITHIN: Int = 50
    private const val MINUS: Char = '\u2212'

    public fun state(length: Int, maxLength: Int?): ComposerCounterState {
        if (maxLength == null) return ComposerCounterState.Hidden
        val remaining = maxLength - length
        if (remaining > SHOW_WITHIN) return ComposerCounterState.Hidden
        val label = if (remaining < 0) "$MINUS${-remaining}" else remaining.toString()
        return ComposerCounterState.Visible(label, overLimit = remaining < 0)
    }

    public fun blocksSend(length: Int, maxLength: Int?): Boolean = maxLength != null && length > maxLength
}
