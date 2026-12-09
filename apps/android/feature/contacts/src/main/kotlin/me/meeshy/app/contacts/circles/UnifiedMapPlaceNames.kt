package me.meeshy.app.contacts.circles

import java.util.concurrent.ConcurrentHashMap
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import me.meeshy.sdk.location.PlaceGeocoder
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import me.meeshy.sdk.model.relation.UnifiedMapZonePlace

/**
 * LES NOMS DES LIEUX DE LA CARTE (#22680), iso `LocationPlaceNamer` (iOS) : le géocodage inverse d'un point, dit à la maille
 * demandée et jamais plus fin ([UnifiedMapZonePlace.name]). Les noms trouvés se gardent pour la session, à la maille : un
 * lieu ne se redemande pas d'une ouverture de zone à l'autre. Sans géocodeur ou hors connexion, rien ne se nomme.
 */
@Singleton
class UnifiedMapPlaceNames @Inject constructor(private val geocoder: PlaceGeocoder) {
    private val known = ConcurrentHashMap<String, String>()

    suspend fun name(point: GeoPoint, precision: SharedLocationPrecision): String? {
        val key = UnifiedMapZonePlace.key(point, precision)
        known[key]?.let { return it }
        val names = try {
            geocoder.reverse(point)?.coarse
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        } ?: return null
        return UnifiedMapZonePlace.name(names, precision)?.also { known[key] = it }
    }
}
