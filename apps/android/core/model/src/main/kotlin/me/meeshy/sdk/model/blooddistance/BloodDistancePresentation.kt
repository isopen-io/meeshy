package me.meeshy.sdk.model.blooddistance

import java.text.NumberFormat
import java.util.Locale

/**
 * Ce que l'écran DIT d'une distance (#18752), sans ressource : la couche écran compose « à 3,2 km », « à 400 m » ou
 * « tout près ». [number] est la valeur au format de nombres de la langue ; [pluralCount] choisit la forme plurielle du
 * libellé parlé (« 3,2 kilomètres ») — Android ne connaît que des quantités entières.
 */
public sealed interface BloodDistanceText {
    public data object Near : BloodDistanceText

    public data class Meters(val number: String, val pluralCount: Int) : BloodDistanceText

    public data class Kilometers(val number: String, val pluralCount: Int) : BloodDistanceText
}

/**
 * La règle d'affichage, une pour toutes les surfaces et les trois plateformes : le serveur a DÉJÀ arrondi (par 100 m sous
 * le kilomètre, au dixième de 1 à 10 km, au kilomètre entier au-delà) ; le client ne recalcule rien. Un kilomètre rond ne
 * porte pas de décimale (« 3 km », jamais « 3,0 km »).
 */
public object BloodDistancePresentation {
    private const val KILOMETER = 1000
    private const val TEN_KILOMETERS = 10_000
    private const val OTHER_FORM = 100
    private val integerPartPlural = setOf("fr", "pt")

    public fun of(distance: BloodDistance, locale: Locale): BloodDistanceText = when (distance.bucket) {
        BloodDistanceBucket.NEAR -> BloodDistanceText.Near
        BloodDistanceBucket.METERS -> BloodDistanceText.Meters(format(distance.meters.toDouble(), 0, locale), distance.meters)
        BloodDistanceBucket.KM -> kilometers(distance.meters, locale)
    }

    private fun kilometers(meters: Int, locale: Locale): BloodDistanceText.Kilometers {
        val km = if (meters >= TEN_KILOMETERS) Math.round(meters / KILOMETER.toDouble()).toDouble() else Math.round(meters / 100.0) / 10.0
        val whole = km % 1.0 == 0.0
        val count = if (whole) km.toInt() else decimalPluralCount(km, locale)
        return BloodDistanceText.Kilometers(format(km, if (whole) 0 else 1, locale), count)
    }

    /** CLDR : en français et en portugais, « 1,5 » se dit au singulier (partie entière 0 ou 1) ; ailleurs, un décimal est pluriel. */
    private fun decimalPluralCount(km: Double, locale: Locale): Int =
        if (locale.language in integerPartPlural) km.toInt() else OTHER_FORM

    private fun format(value: Double, fractionDigits: Int, locale: Locale): String =
        NumberFormat.getNumberInstance(locale).apply {
            minimumFractionDigits = 0
            maximumFractionDigits = fractionDigits
        }.format(value)

    /** Combien de temps [state] reste affichable à [nowMillis] ; `null` s'il ne l'est plus (ou n'existe pas). */
    public fun visibleFor(state: BloodDistanceState?, nowMillis: Long): Long? =
        state?.takeIf { it.isLiveAt(nowMillis) }?.let { it.expiresAtMillis - nowMillis }

    /** Mon propre état ne m'est jamais montré, une identité vide non plus. */
    public fun shows(userId: String?, viewerId: String?): Boolean = !userId.isNullOrBlank() && userId != viewerId
}
