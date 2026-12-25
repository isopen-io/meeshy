package me.meeshy.sdk.model.lifetime

/** Ce que dit une saisie de la zone libre. */
sealed interface TypedLifetime {
    data object Blank : TypedLifetime

    data object TooShort : TypedLifetime

    data object TooLong : TypedLifetime

    data class Readable(val seconds: Int) : TypedLifetime
}

/**
 * La zone libre de la durée de vie (planche D1 à D3) : des minutes, tapées en chiffres. [current] est la durée en vigueur,
 * en secondes ; le bouton « Appliquer » n'existe que pour [applicable], une valeur admise et différente d'elle.
 */
data class MessageLifetimeDraft(val digits: String, val current: Int?) {

    val typed: TypedLifetime
        get() {
            val minutes = digits.toLongOrNull() ?: return TypedLifetime.Blank
            val seconds = minutes * MessageLifetime.STEP_SECONDS
            return when {
                seconds < MessageLifetime.MIN_SECONDS -> TypedLifetime.TooShort
                seconds > MessageLifetime.MAX_SECONDS -> TypedLifetime.TooLong
                else -> TypedLifetime.Readable(seconds.toInt())
            }
        }

    val applicable: Int? get() = (typed as? TypedLifetime.Readable)?.seconds?.takeIf { it != current }

    /** Garde les chiffres d'un texte tapé ou collé, dans n'importe quelle écriture ; ni séparateur ni zéro de tête. */
    fun typing(text: String): MessageLifetimeDraft = copy(
        digits = text.mapNotNull { char -> Character.digit(char, RADIX).takeIf { it >= 0 } }
            .joinToString("")
            .trimStart('0')
            .take(MAX_DIGITS)
            .ifEmpty { if (text.any { Character.digit(it, RADIX) == 0 }) "0" else "" },
    )

    /** La durée a changé ailleurs : un champ que personne n'a touché la suit, une saisie en cours reste. */
    fun following(next: Int?): MessageLifetimeDraft = if (this == of(current)) of(next) else copy(current = next)

    companion object {
        private const val RADIX = 10
        private const val MAX_DIGITS = 8

        fun of(current: Int?): MessageLifetimeDraft =
            MessageLifetimeDraft(digits = current?.let { (it / MessageLifetime.STEP_SECONDS).toString() }.orEmpty(), current = current)
    }
}
