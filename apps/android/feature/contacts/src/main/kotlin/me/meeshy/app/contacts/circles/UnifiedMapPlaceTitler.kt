package me.meeshy.app.contacts.circles

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import me.meeshy.sdk.location.PlaceGeocoder
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.relation.MapPublicationRules
import me.meeshy.sdk.model.relation.SharedLocationBounds
import me.meeshy.sdk.model.relation.UnifiedMapPlaceMemory
import me.meeshy.sdk.model.relation.UnifiedMapPlaceParts
import me.meeshy.sdk.model.relation.UnifiedMapPlaceTitle

/** Ce que le géocodage inverse sait d'un point ; `null` : rien (hors ligne, échec, aucun géocodeur sur l'appareil). */
internal fun interface UnifiedMapPlaceGeocoding {
    suspend fun parts(point: GeoPoint): UnifiedMapPlaceParts?
}

/**
 * QUI NOMME CE QUE LA CARTE MONTRE (#24074), iso `UnifiedMapPlaceTitler` (iOS) : le géocodage inverse du CENTRE du cadre,
 * [calmMs] après qu'il s'est posé. Un cadre plus récent annule l'attente du précédent et une réponse en retard ne se publie
 * pas. Une maille déjà nommée répond tout de suite, sans réseau ([UnifiedMapPlaceMemory], 120 mailles). Hors ligne, en
 * échec ou sans géocodeur, le dernier titre reste : ni vide, ni attente affichée.
 *
 * Appelé depuis le fil principal seulement ; [title] ne change que quand le NOM change, pas à chaque image du geste.
 */
internal class UnifiedMapPlaceTitler(
    private val geocoder: UnifiedMapPlaceGeocoding,
    private val scope: CoroutineScope,
    private val calmMs: Long = UnifiedMapPlaceTitle.CALM_MS,
) {
    private val _title = MutableStateFlow<UnifiedMapPlaceTitle?>(null)
    val title: StateFlow<UnifiedMapPlaceTitle?> = _title.asStateFlow()

    private var memory = UnifiedMapPlaceMemory()
    private var generation = 0
    private var pending: Job? = null

    /** Le cadre de la carte a bougé ; `null` (cadre illisible) ne change rien. */
    fun moved(bounds: SharedLocationBounds?) {
        bounds ?: return
        pending?.cancel()
        generation += 1
        val asked = generation
        val radiusKm = MapPublicationRules.radiusKm(bounds)
        val center = MapPublicationRules.center(bounds)
        val key = UnifiedMapPlaceTitle.cacheKey(center, UnifiedMapPlaceTitle.level(radiusKm))
        val known = memory[key]
        if (known != null) {
            publish(known, radiusKm)
            return
        }
        pending = scope.launch {
            delay(calmMs)
            val parts = named(center) ?: return@launch
            memory = memory.keeping(key, parts)
            if (asked == generation) publish(parts, radiusKm)
        }
    }

    private suspend fun named(center: GeoPoint): UnifiedMapPlaceParts? = try {
        geocoder.parts(center)
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        null
    }

    private fun publish(parts: UnifiedMapPlaceParts, radiusKm: Double) {
        UnifiedMapPlaceTitle.resolve(radiusKm, parts)?.let { _title.value = it }
    }
}

/** Le titreur de la carte, sur la portée de l'écran : quitter la carte annule l'attente en cours. */
@HiltViewModel
internal class UnifiedMapPlaceTitleViewModel @Inject constructor(geocoder: PlaceGeocoder) : ViewModel() {
    private val titler = UnifiedMapPlaceTitler({ point -> geocoder.place(point)?.parts }, viewModelScope)

    val title: StateFlow<UnifiedMapPlaceTitle?> = titler.title

    fun moved(bounds: SharedLocationBounds?) = titler.moved(bounds)
}
