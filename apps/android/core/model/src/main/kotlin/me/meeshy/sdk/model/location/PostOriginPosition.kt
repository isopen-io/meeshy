package me.meeshy.sdk.model.location

import kotlinx.serialization.Serializable
import me.meeshy.sdk.model.PrivacyPreferences

/**
 * La position d'ORIGINE d'une publication — la VILLE d'où elle part (`originPosition` de `POST /posts`, contrat de
 * `services/gateway/src/services/location/postOriginPosition.ts`). Distincte du LIEU que l'auteur nomme (`location`).
 *
 * La position précise ne quitte jamais l'appareil : [of] arrondit à la grille CITY (0,1°, ~10 km) AVANT l'envoi — le
 * serveur ré-arrondit en défense. `city` et `countryCode` viennent du géocodage inverse de l'appareil, au mieux : absents,
 * la publication part avec le seul point arrondi.
 */
@Serializable
data class PostOriginPosition(
    val latitude: Double,
    val longitude: Double,
    val city: String? = null,
    val countryCode: String? = null,
) {
    companion object {
        /** `MAX_CITY_LENGTH` de la passerelle : au-delà, la ville est tronquée plutôt que refusée. */
        const val MAX_CITY_LENGTH: Int = 120

        /** La grille CITY : un dixième de degré. */
        private const val CITY_GRID_FACTOR: Double = 10.0

        /**
         * L'origine arrondie, ou `null` pour une coordonnée hors du globe ou non finie. La ville est rognée et bornée,
         * le pays n'est retenu que sous la forme ISO 3166-1 alpha-2 (deux lettres, en capitales).
         */
        fun of(latitude: Double, longitude: Double, city: String? = null, countryCode: String? = null): PostOriginPosition? {
            if (!latitude.isFinite() || !longitude.isFinite()) return null
            if (latitude !in -90.0..90.0 || longitude !in -180.0..180.0) return null
            return PostOriginPosition(
                latitude = roundToCityGrid(latitude),
                longitude = roundToCityGrid(longitude),
                city = city?.trim()?.takeIf { it.isNotEmpty() }?.take(MAX_CITY_LENGTH),
                countryCode = countryCode?.trim()?.takeIf { code -> code.length == 2 && code.all { it in 'a'..'z' || it in 'A'..'Z' } }
                    ?.uppercase(),
            )
        }

        /** 48.8973 → 48.9 ; -58.3816 → -58.4 (jamais -58.400000000000006). */
        fun roundToCityGrid(value: Double): Double = Math.round(value * CITY_GRID_FACTOR) / CITY_GRID_FACTOR
    }
}

/**
 * Faut-il joindre la ville à une publication ? Seulement quand l'autorisation de localisation est DÉJÀ accordée (jamais
 * demandée au moment de publier) et que l'auteur n'a pas coupé « Joindre ma ville à mes publications ».
 */
object PostOriginPolicy {
    /** Le délai au-delà duquel la publication part sans ville : la position ne retarde jamais la publication. */
    const val BUDGET_MILLIS: Long = 1_500L

    /** La part du délai laissée au relevé ; le reste va au géocodage inverse. */
    const val FIX_BUDGET_MILLIS: Long = 1_000L

    /** Une origine résolue sert les publications suivantes pendant ce temps (plusieurs diapositives d'une story). */
    const val REUSE_MILLIS: Long = 60_000L

    fun attaches(privacy: PrivacyPreferences?, locationPermissionGranted: Boolean): Boolean =
        locationPermissionGranted && privacy?.attachCityToPublications != false
}
