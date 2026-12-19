package me.meeshy.sdk.model.relation

import java.util.Locale
import kotlin.math.floor
import me.meeshy.sdk.model.location.GeoPoint

/** Les deux couches de la carte unifiée. */
public enum class UnifiedMapLayer { PEOPLE, PUBLICATIONS }

/** Une bannière de la carte unifiée (planche, états E2 à E4) : elle dit, sans jamais cacher la carte. */
public sealed interface UnifiedMapBanner {
    public data object Offline : UnifiedMapBanner
    public data class LayerFailed(val layer: UnifiedMapLayer) : UnifiedMapBanner
    public data object LocationRefused : UnifiedMapBanner
}

/**
 * LES BANNIÈRES (#22649), iso `UnifiedMapNotices` (iOS) : hors ligne, UNE bannière le dit (les échecs qui en découlent ne
 * s'y ajoutent pas) ; une couche en échec est nommée seule, l'autre reste ; l'accès refusé à ma position vient après. La
 * carte ne dit jamais « rien ici » (#21420).
 */
public object UnifiedMapBanners {
    public fun make(peopleFailed: Boolean, publicationsFailed: Boolean, isOffline: Boolean, isLocationRefused: Boolean): List<UnifiedMapBanner> {
        val failed = listOf(UnifiedMapLayer.PEOPLE to peopleFailed, UnifiedMapLayer.PUBLICATIONS to publicationsFailed)
            .filter { it.second }
            .map { UnifiedMapBanner.LayerFailed(it.first) }
        val layers = if (isOffline) listOf(UnifiedMapBanner.Offline) else failed
        return layers + listOfNotNull(UnifiedMapBanner.LocationRefused.takeIf { isLocationRefused })
    }
}

/** « N personnes voient ta position » : la capsule ne paraît que si quelqu'un la voit. */
public object UnifiedMapViewers {
    public fun count(recipients: Int): Int? = recipients.takeIf { it > 0 }
}

/**
 * CE QUE LA CARTE GARDE POUR LA SESSION (#22649), iso `UnifiedMapFrameStore` (iOS) : par cadre, en mémoire seulement,
 * bornée à [CAPACITY]. La réponse de la passerelle dépend du lecteur (auteurs bloqués écartés) : elle n'est jamais
 * partagée entre deux comptes ([UnifiedMapMemoryOwner]) et rien n'en part sur le disque. Immuable : chaque garde rend une
 * nouvelle mémoire.
 */
public class UnifiedMapFrameMemory<V> private constructor(private val keysByAge: List<String>, private val valuesByKey: Map<String, V>) {
    public constructor() : this(emptyList(), emptyMap())

    /** La dernière valeur gardée, quel que soit son cadre : ce que la carte montre à la réouverture. */
    public val latest: V? get() = keysByAge.lastOrNull()?.let(valuesByKey::get)

    public fun value(key: String): V? = valuesByKey[key]

    public fun keep(key: String, value: V): UnifiedMapFrameMemory<V> {
        val aged = keysByAge.filterNot { it == key } + key
        val kept = aged.takeLast(CAPACITY)
        return UnifiedMapFrameMemory(kept, (valuesByKey + (key to value)).filterKeys { it in kept })
    }

    public companion object {
        public const val CAPACITY: Int = 32
    }
}

/**
 * La clé d'un cadre (iso `NearbyDiscoveryQuery.cacheKey`) : quantifiée sur la maille que la passerelle sert pour ce rayon,
 * un micro-déplacement garde la même.
 */
public object UnifiedMapFrameKey {
    public fun of(center: GeoPoint, radiusKm: Double): String {
        val radius = MapPublicationRules.requestedRadiusKm(radiusKm)
        val step = MapPublicationRules.cellSize(radius).degrees
        val latitude = floor(center.latitude / step + 0.5) * step
        val longitude = floor(center.longitude / step + 0.5) * step
        return String.format(Locale.ROOT, "nearby:%.4f,%.4f,%.3f", latitude, longitude, radius)
    }
}

/**
 * À qui une mémoire de session appartient (iso `UnifiedMapDensityStoreHolder`) : le compte ouvert et les personnes bloquées
 * à l'ouverture. Un autre compte, une déconnexion ou un blocage neuf changent ce que la passerelle sert : la mémoire ne sert
 * plus et repart vide.
 */
public data class UnifiedMapMemoryOwner(val userId: String, val blocked: Set<String>) {
    public fun serves(userId: String?, blocked: Set<String>): Boolean = userId == this.userId && this.blocked.containsAll(blocked)
}
