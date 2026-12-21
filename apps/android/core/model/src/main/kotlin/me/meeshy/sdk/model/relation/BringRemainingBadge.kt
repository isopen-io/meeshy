package me.meeshy.sdk.model.relation

import java.util.Locale

/**
 * CE QUE L'ICÔNE DU BRING DIT DE CE QUI RESTE (#24076), iso `BringRemainingBadge` (iOS) : rien tant qu'il en reste plusieurs
 * (ou sans limite) ; une pastille « 1 » quand il n'en reste qu'UN ; épuisé, l'état d'indisponibilité de l'hôte. Le compte
 * complet ne s'écrit plus : il se dit.
 */
public enum class BringRemainingBadge {
    SILENT,
    LAST,
    EXHAUSTED,
    ;

    /** Le chiffre de la pastille, dans les chiffres de la langue ; `null` : aucune pastille. */
    public fun text(locale: Locale): String? = if (this == LAST) String.format(locale, "%d", 1) else null

    public companion object {
        public fun resolve(remainingToday: Int?): BringRemainingBadge = when {
            remainingToday == null -> SILENT
            remainingToday <= 0 -> EXHAUSTED
            remainingToday == 1 -> LAST
            else -> SILENT
        }

        public fun resolve(availability: BringAvailability?): BringRemainingBadge =
            if (availability == null || !availability.available) SILENT else resolve(availability.remainingToday)
    }
}
