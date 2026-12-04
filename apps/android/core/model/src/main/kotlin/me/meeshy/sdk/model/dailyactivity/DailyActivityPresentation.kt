package me.meeshy.sdk.model.dailyactivity

import java.text.NumberFormat
import java.util.Locale
import me.meeshy.sdk.model.relation.RelationLevel

/**
 * Ce que mes pas du jour DISENT (#18750) — lois pures, aucune ressource : « 6 400 pas · 4,2 km aujourd'hui » se compose
 * dans la couche écran, sept langues, nombres au format de la locale. Aucune interprétation (ni « insuffisant », ni score).
 */
public object DailyActivityPresentation {
    private const val OTHER_FORM = 100
    private val integerPartPlural = setOf("fr", "pt")

    public fun steps(steps: Int, locale: Locale): String = NumberFormat.getIntegerInstance(locale).format(steps)

    /**
     * Les kilomètres au dixième, sans décimale inutile (« 4,2 », « 10 », « 12,3 »), et la quantité qui choisit la forme
     * plurielle du libellé parlé : la règle CLDR de `BloodDistancePresentation` (#18752) — en français et en portugais
     * « 1,5 » se dit au singulier, ailleurs un décimal est pluriel ; Android ne connaît que des quantités entières.
     */
    public fun kilometers(meters: Int, locale: Locale): DailyActivityDistanceText {
        val km = meters / 1_000.0
        val whole = meters % 1_000 == 0
        val count = when {
            whole -> meters / 1_000
            locale.language in integerPartPlural -> km.toInt()
            else -> OTHER_FORM
        }
        val number = NumberFormat.getNumberInstance(locale).apply {
            minimumFractionDigits = 0
            maximumFractionDigits = 1
        }.format(km)
        return DailyActivityDistanceText(number, count)
    }
}

/** Une distance dite : le nombre au format de la langue, et la quantité du pluriel parlé. */
public data class DailyActivityDistanceText(val number: String, val pluralCount: Int)

/**
 * Qui voit quoi, côté CLIENT (la loi reste au serveur, ceci ne fait que choisir quoi PROPOSER) : les pas se partagent aux
 * Sangs (`health.activity`, BLOOD), servis par défaut une fois l'accord GLOBAL donné, et retirables pour UN Sang sans rien
 * rétrograder. Mon propre état n'est jamais rangé comme celui d'un autre.
 */
public object DailyActivityPersonRules {
    public fun mayShare(level: RelationLevel): Boolean = level >= RelationLevel.BLOOD

    public fun checked(shared: Boolean, consentCurrent: Boolean): Boolean = shared && consentCurrent

    public fun shows(userId: String?, viewerId: String?): Boolean = !userId.isNullOrBlank() && userId != viewerId
}

/** Ce que la section de « Moi » montre de l'accord global. */
public enum class DailyActivityConsentView {
    /** Pas encore lu : rien d'actif. */
    UNKNOWN,

    /** Refusé sous 15 ans déclarés : une phrase, aucun interrupteur actif. */
    MINOR,

    /** Jamais donné (ou retiré) : l'interrupteur, jamais pré-coché. */
    NEEDED,

    /** Donné sur un texte qui a changé : à redemander. */
    STALE,
    GRANTED,
    ;

    public companion object {
        public fun of(consent: DailyActivityConsent?, minorRefused: Boolean): DailyActivityConsentView = when {
            minorRefused -> MINOR
            consent == null -> UNKNOWN
            consent.isCurrent -> GRANTED
            consent.consentedAt != null -> STALE
            else -> NEEDED
        }
    }
}
