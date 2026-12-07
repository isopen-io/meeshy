package me.meeshy.sdk.model.relation

import java.text.Normalizer
import java.util.Locale
import kotlin.math.floor
import kotlin.math.max
import me.meeshy.sdk.model.NearbyDensityCell
import me.meeshy.sdk.model.location.GeoPoint

/*
 * LES RÈGLES DE LA CARTE UNIFIÉE, SUR ANDROID (#22644) — miroir de `UnifiedMapRules.swift` (SDK iOS, #21323, planche
 * `docs/product/carte-unifiee-vue-finale.html`). Une seule carte porte deux couches : la densité des publications par
 * type, et les personnes qui me partagent leur position. Des fonctions pures : elles ne lisent aucun service, ne rendent
 * aucune position plus fine et n'ouvrent rien que la loi d'accès (`RelationFeature.minimumLevel`) n'ouvre déjà.
 */

/** Ce qu'on touche sur la carte. */
public enum class UnifiedMapTouch { DENSE_ZONE, PUBLICATION, PERSON, RAIL, EMPTY_MAP }

/** La couche qui a le focus. L'autre reste visible, atténuée. */
public enum class UnifiedMapFocus {
    FRIENDS,
    PUBLICATIONS,
    ;

    /** L'opacité de la couche de densité : pleine quand elle a le focus, atténuée sinon, jamais nulle. */
    public val densityOpacity: Double get() = if (this == PUBLICATIONS) 1.0 else DIMMED_DENSITY

    /** L'opacité des épingles d'amis : pleines quand ils ont le focus, atténuées côté publications (#22640). */
    public val peopleOpacity: Double get() = if (this == FRIENDS) 1.0 else DIMMED_PEOPLE

    /** Le rail d'avatars est déplié côté amis, replié en poignée côté publications. */
    public val expandsRail: Boolean get() = this == FRIENDS

    /** La densité ne s'atténue que derrière des amis localisés : seule sur la carte, elle reste pleine. */
    public fun densityOpacity(hasLocatedPeople: Boolean): Double = if (hasLocatedPeople) densityOpacity else 1.0

    /** Le focus après un toucher : c'est ce qu'on touche qui choisit, aucun interrupteur. */
    public fun after(touch: UnifiedMapTouch): UnifiedMapFocus = when (touch) {
        UnifiedMapTouch.DENSE_ZONE, UnifiedMapTouch.PUBLICATION -> PUBLICATIONS
        UnifiedMapTouch.PERSON, UnifiedMapTouch.RAIL -> FRIENDS
        UnifiedMapTouch.EMPTY_MAP -> this
    }

    private companion object {
        const val DIMMED_DENSITY = 0.3
        const val DIMMED_PEOPLE = 0.55
    }
}

/** D'où l'on ouvre la carte : le bouton de Chats, celui de Feed, une personne (fiche, notification), un lieu de publication. */
public sealed interface UnifiedMapEntry {
    public data object Chats : UnifiedMapEntry
    public data object Feed : UnifiedMapEntry
    public data class Person(val id: String) : UnifiedMapEntry
    public data object Place : UnifiedMapEntry

    public val focus: UnifiedMapFocus
        get() = when (this) {
            Chats, is Person -> UnifiedMapFocus.FRIENDS
            Feed, Place -> UnifiedMapFocus.PUBLICATIONS
        }

    public val selectedPersonId: String? get() = (this as? Person)?.id
}

/** Le fond de carte, que le second bouton flottant fait tourner et que l'app retient d'une ouverture à l'autre. */
public enum class UnifiedMapStyle(public val storageValue: String) {
    STANDARD("standard"),
    SATELLITE("satellite"),
    RELIEF("relief"),
    ;

    public val next: UnifiedMapStyle
        get() = when (this) {
            STANDARD -> SATELLITE
            SATELLITE -> RELIEF
            RELIEF -> STANDARD
        }

    /** Le fond suivant parmi ceux qu'une source de tuiles sert : un cran sans source est sauté, jamais inventé. */
    public fun next(served: Set<UnifiedMapStyle>): UnifiedMapStyle =
        generateSequence(next) { it.next }.take(entries.size).firstOrNull { it in served } ?: STANDARD

    public companion object {
        /**
         * Les fonds que les tuiles raster d'Android savent poser : le plan (OSM) et l'imagerie (Esri World_Imagery). Le
         * relief attend que #22660 tranche sa source.
         */
        public val SERVED_BY_TILES: Set<UnifiedMapStyle> = setOf(STANDARD, SATELLITE)

        /** Une valeur retenue qu'on ne reconnaît pas, ou qu'aucune source ne sert, revient au plan. */
        public fun fromStorage(stored: String?, served: Set<UnifiedMapStyle> = entries.toSet()): UnifiedMapStyle =
            entries.firstOrNull { it.storageValue == stored }?.takeIf { it in served } ?: STANDARD
    }
}

/** Le rail : l'ordre des personnes, et qui vient au balayage de la fiche. */
public object UnifiedMapRail {
    public enum class Direction { NEXT, PREVIOUS }

    /**
     * Du plus près au plus loin quand au moins une distance est connue ; sinon par cercle (Sang, Proche, Ami, non servi),
     * puis par nom sans casse ni accent, l'identifiant départageant.
     */
    public fun order(people: List<NearbyPlacement>, names: Map<String, String>): List<String> {
        if (people.any { it.distanceMeters != null }) {
            return NearbyRules.arranged(people, NearbyCircleFilter.ALL, NearbySort.NEAREST).map { it.id }
        }
        val folded = people.associate { it.id to fold(names[it.id] ?: it.id) }
        return people
            .sortedWith(compareBy<NearbyPlacement>({ circleRank(it.circle) }, { folded[it.id] }, { it.id }))
            .map { it.id }
    }

    /**
     * Le rail des personnes localisées (#22646) : leur distance à MOI quand ma position est connue, sinon par cercle puis
     * par nom. La distance se mesure sur la position SERVIE, jamais plus fine.
     */
    public fun located(pins: List<SharedLocationPin>, me: GeoPoint?): List<String> = order(
        people = pins.map { pin ->
            NearbyPlacement(
                id = pin.userId,
                circle = pin.circle,
                distanceMeters = me?.let { LocationMapRules.distanceMeters(it.latitude, it.longitude, pin.point.latitude, pin.point.longitude) },
            )
        },
        names = pins.mapNotNull { pin -> pin.name?.let { pin.userId to it } }.toMap(),
    )

    /**
     * La personne suivante ou précédente dans l'ordre du rail. `null` en bout de rail (la fiche résiste, sans boucle) ; une
     * personne sortie du rail rend la main à la première.
     */
    public fun neighbor(selected: String?, rail: List<String>, direction: Direction): String? {
        val index = selected?.let(rail::indexOf)?.takeIf { it >= 0 } ?: return rail.firstOrNull()
        return rail.getOrNull(if (direction == Direction.NEXT) index + 1 else index - 1)
    }

    private fun fold(name: String): String =
        Normalizer.normalize(name, Normalizer.Form.NFD).replace(COMBINING_MARKS, "").lowercase(Locale.ROOT)

    private fun circleRank(circle: SharedLocationCircle?): Int = when (circle) {
        SharedLocationCircle.BLOOD -> 0
        SharedLocationCircle.CLOSE -> 1
        SharedLocationCircle.FRIEND -> 2
        null -> 3
    }

    private val COMBINING_MARKS = Regex("\\p{Mn}+")
}

/** Une personne localisée, telle que la liste d'une zone la range. */
public data class UnifiedMapZonePerson(val id: String, val circle: SharedLocationCircle?, val point: GeoPoint)

/** La liste d'une zone, côté personnes : « Mes amis », « Mes proches », « Mon sang ». */
public object UnifiedMapZonePeople {
    /**
     * Les personnes du cercle demandé, de la plus proche de la zone à la plus éloignée. Un cercle non servi n'entre dans
     * aucune liste : on ne range personne dans un cercle qu'on ne connaît pas.
     */
    public fun order(people: List<UnifiedMapZonePerson>, around: GeoPoint, circle: SharedLocationCircle): List<String> {
        val placements = people.filter { it.circle == circle }.map { person ->
            NearbyPlacement(
                id = person.id,
                circle = person.circle,
                distanceMeters = LocationMapRules.distanceMeters(
                    around.latitude, around.longitude, person.point.latitude, person.point.longitude,
                ),
            )
        }
        return NearbyRules.arranged(placements, NearbyCircleFilter.ALL, NearbySort.NEAREST).map { it.id }
    }
}

/**
 * La distance qui se dit sur la fiche d'une personne. Calculée sur l'appareil ; un partage flou ne rend jamais un chiffre
 * qui affinerait la position que la personne a choisi d'arrondir.
 */
public sealed interface UnifiedMapDistance {
    public data class Exact(val meters: Double, val walkingMinutes: Int?) : UnifiedMapDistance
    public data class Approximate(val meters: Double) : UnifiedMapDistance
    public data object Unknown : UnifiedMapDistance

    public companion object {
        public fun resolve(from: GeoPoint?, to: GeoPoint, precision: SharedLocationPrecision): UnifiedMapDistance =
            ofMeters(from?.let { LocationMapRules.distanceMeters(it.latitude, it.longitude, to.latitude, to.longitude) }, precision)

        /** Une distance déjà mesurée sur la position servie, dite à la maille de cette position : jamais plus fine. */
        public fun ofMeters(meters: Double?, precision: SharedLocationPrecision): UnifiedMapDistance {
            if (meters == null || !meters.isFinite()) return Unknown
            val step = approximationStepMeters(precision)
                ?: return Exact(meters, LocationMapRules.walkingMinutes(meters))
            return Approximate(max(step, floor(meters / step + 0.5) * step))
        }

        /** Le pas d'arrondi d'une distance vers une position floutée : la maille servie (quartier ≈ 1 km, ville ≈ 10 km). */
        private fun approximationStepMeters(precision: SharedLocationPrecision): Double? = when (precision) {
            SharedLocationPrecision.EXACT -> null
            SharedLocationPrecision.NEIGHBORHOOD -> 1_000.0
            SharedLocationPrecision.CITY -> 10_000.0
        }
    }
}

/** Une action de la fiche d'une personne sur la carte. */
public enum class UnifiedMapPersonAction { CALL, WRITE, TALKIE, BRING }

public object UnifiedMapPersonActions {
    /**
     * Les actions offertes, dans l'ordre de la fiche. Ce que le cercle n'ouvre pas est absent, sans cadenas. Un cercle non
     * servi n'ouvre que ce qui ne dépend pas de lui. Hors ligne, seul écrire reste : il part en file.
     */
    public fun offered(circle: SharedLocationCircle?, isOffline: Boolean, bringIsAvailable: Boolean): List<UnifiedMapPersonAction> =
        UnifiedMapPersonAction.entries.filter { action ->
            when (action) {
                UnifiedMapPersonAction.WRITE -> true
                UnifiedMapPersonAction.CALL -> !isOffline
                UnifiedMapPersonAction.TALKIE -> !isOffline && opens(RelationFeature.TALKIE, circle)
                UnifiedMapPersonAction.BRING -> !isOffline && bringIsAvailable && opens(RelationFeature.BRING, circle)
            }
        }

    private fun opens(feature: RelationFeature, circle: SharedLocationCircle?): Boolean =
        circle != null && circle.level >= feature.minimumLevel
}

/** Ce que la zone dit d'elle sous son titre : « surtout des réels », ou une zone mêlée. Jamais un compte. */
public sealed interface UnifiedMapZoneHeadline {
    public data class Mostly(val kind: PublicationKind) : UnifiedMapZoneHeadline
    public data object Mixed : UnifiedMapZoneHeadline

    public companion object {
        public fun of(cell: NearbyDensityCell, enabled: Set<PublicationKind>): UnifiedMapZoneHeadline =
            MapDensity.dominant(cell, enabled)?.let(::Mostly) ?: Mixed
    }
}

/** Le choix sous le titre de la feuille d'une zone : ses publications, ou les personnes d'un de mes cercles. */
public enum class UnifiedMapZoneTab(public val circle: SharedLocationCircle?) {
    PUBLICATIONS(null),
    FRIENDS(SharedLocationCircle.FRIEND),
    CLOSE(SharedLocationCircle.CLOSE),
    BLOOD(SharedLocationCircle.BLOOD),
    ;

    public companion object {
        /** Les onglets montés (#22641, #21420 : rien ne se dit « aucun ») : les publications, puis les cercles peuplés. */
        public fun <T> mounted(peopleByTab: Map<UnifiedMapZoneTab, List<T>>): List<UnifiedMapZoneTab> =
            entries.filter { it == PUBLICATIONS || !peopleByTab[it].isNullOrEmpty() }
    }
}
