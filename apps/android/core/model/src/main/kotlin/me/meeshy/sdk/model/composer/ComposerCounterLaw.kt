package me.meeshy.sdk.model.composer

/** Ce que le compteur dit au verre : ce qui RESTE avant la limite (loi 13, #22490), négatif au-delà. */
public sealed interface ComposerCounterState {
    public data object Hidden : ComposerCounterState

    /** [remaining] est négatif au-delà de la limite ; ce qui s'affiche et ce qui se dit en découlent. */
    public data class Visible(val remaining: Int) : ComposerCounterState {
        public val overLimit: Boolean get() = remaining < 0

        /** Le reste, ou le dépassement précédé du signe moins typographique (U+2212), jamais du trait d'union. */
        public val label: String get() = if (overLimit) "$MINUS${-remaining}" else remaining.toString()

        /** Ce que TalkBack dit (iOS `ComposerCharacterBudget.spoken`) : un nombre seul ne dit ni « reste » ni « trop ». */
        public val spoken: Spoken get() = if (overLimit) Spoken.Exceeded(-remaining) else Spoken.Remaining(remaining)
    }

    /** La phrase parlée, résolue en ressource par la couche UI : le dépassement se dit en valeur absolue. */
    public sealed interface Spoken {
        public data class Remaining(val count: Int) : Spoken
        public data class Exceeded(val count: Int) : Spoken
    }
}

private const val MINUS: Char = '\u2212'

/**
 * La loi du compteur : absent sans limite, visible à 50 caractères de la limite, il compte ce qui reste.
 * Dépasser ne tronque ni ne refuse rien : le compteur passe en négatif (couleur d'erreur) et seul l'envoi s'éteint.
 * La mesure est celle du serveur (`content.length`) : des unités UTF-16, donc `String.length`.
 */
public object ComposerCounterLaw {
    public const val SHOW_WITHIN: Int = 50

    public fun state(length: Int, maxLength: Int?): ComposerCounterState {
        if (maxLength == null) return ComposerCounterState.Hidden
        val remaining = maxLength - length
        if (remaining > SHOW_WITHIN) return ComposerCounterState.Hidden
        return ComposerCounterState.Visible(remaining)
    }

    public fun blocksSend(length: Int, maxLength: Int?): Boolean = maxLength != null && length > maxLength
}
