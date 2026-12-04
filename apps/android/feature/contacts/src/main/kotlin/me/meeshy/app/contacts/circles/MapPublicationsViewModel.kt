package me.meeshy.app.contacts.circles

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.NearbyDensityCell
import me.meeshy.sdk.model.displayContent
import me.meeshy.sdk.model.NearbyDensityCellSize
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.relation.MapDensity
import me.meeshy.sdk.model.relation.MapListedPublication
import me.meeshy.sdk.model.relation.MapPublication
import me.meeshy.sdk.model.relation.MapPublicationMode
import me.meeshy.sdk.model.relation.MapPublicationRules
import me.meeshy.sdk.model.relation.PublicationKind
import me.meeshy.sdk.model.relation.SharedLocationBounds
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.post.NearbyMapPost
import me.meeshy.sdk.post.PostRepository
import me.meeshy.sdk.session.SessionRepository

/** Ce que la couche publications de la carte peint, et ce que sa liste lit. */
data class MapPublicationsState(
    val mode: MapPublicationMode = MapPublicationMode.DEFAULT,
    val enabled: Set<PublicationKind> = PublicationKind.entries.toSet(),
    val cells: List<NearbyDensityCell> = emptyList(),
    val cellSize: NearbyDensityCellSize? = null,
    val posts: List<NearbyMapPost> = emptyList(),
    val center: GeoPoint? = null,
    val radiusKm: Double? = null,
    val previews: Map<String, String> = emptyMap(),
) {
    val showsDensity: Boolean get() = radiusKm?.let { MapPublicationRules.showsDensity(mode, it) } ?: true

    private val loads: Boolean get() = radiusKm?.let { MapPublicationRules.loadsPublications(it) } ?: false

    val peak: Int get() = MapDensity.peak(cells, enabled)

    /** Les épingles : vue serrée, hors liste, types allumés. */
    val pins: List<MapPublication>
        get() = if (radiusKm != null && MapPublicationRules.showsPins(mode, radiusKm)) {
            posts.map { it.publication }.filter { it.kind in enabled }
        } else {
            emptyList()
        }

    /** La liste du cadre, de la plus proche à la plus lointaine ; vide hors du mode liste. */
    val listed: List<MapListedPublication>
        get() {
            val at = center ?: return emptyList()
            if (mode != MapPublicationMode.LIST || !loads) return emptyList()
            return MapPublicationRules.listed(posts.map { it.publication }, at, enabled)
        }

    fun post(id: String): NearbyMapPost? = posts.firstOrNull { it.publication.id == id }
}

/**
 * LA COUCHE PUBLICATIONS DE LA CARTE, SUR ANDROID (#21570) — iso `UnifiedMapViewModel` (iOS, #21558). La densité se
 * peint toujours (mode par défaut) ; sous 5 km, les publications du cadre se demandent, leurs épingles paraissent par-dessus
 * la densité et la liste les lit. Chaque cadre attend un temps de calme : un glisser ne fait pas une requête par image.
 * Un échec garde ce que la carte montrait : jamais une carte vidée par une panne.
 */
@HiltViewModel
class MapPublicationsViewModel internal constructor(
    private val density: suspend (Double, Double, Double, NearbyDensityCellSize) -> NetworkResult<List<NearbyDensityCell>>,
    private val posts: suspend (Double, Double, Double) -> NetworkResult<List<NearbyMapPost>>,
    private val calmMillis: Long,
    private val preferences: () -> LanguageResolver.ContentLanguagePreferences? = { null },
) : ViewModel() {

    @Inject
    constructor(repository: PostRepository, session: SessionRepository) : this(
        density = { lat, lng, radius, size -> repository.nearbyDensity(lat, lng, radius, size) },
        posts = { lat, lng, radius -> repository.nearbyMapPosts(lat, lng, radius) },
        calmMillis = CALM_MILLIS,
        preferences = { session.currentUser.value },
    )

    private val _state = MutableStateFlow(MapPublicationsState())
    val state: StateFlow<MapPublicationsState> = _state.asStateFlow()

    private var pending: Job? = null

    fun frameChanged(bounds: SharedLocationBounds?) {
        val frame = bounds ?: return
        val radiusKm = MapPublicationRules.radiusKm(frame)
        val center = MapPublicationRules.center(frame)
        _state.update { it.copy(center = center, radiusKm = radiusKm) }
        pending?.cancel()
        pending = viewModelScope.launch {
            delay(calmMillis)
            load(center, radiusKm)
        }
    }

    fun cycleMode() {
        _state.update { it.copy(mode = it.mode.next) }
    }

    /** Allume ou éteint un type ; le dernier type allumé le reste : une couche sans type ne montrerait rien. */
    fun toggle(kind: PublicationKind) {
        _state.update { current ->
            when {
                kind !in current.enabled -> current.copy(enabled = current.enabled + kind)
                current.enabled.size > 1 -> current.copy(enabled = current.enabled - kind)
                else -> current
            }
        }
    }

    private suspend fun load(center: GeoPoint, radiusKm: Double) {
        val size = MapPublicationRules.cellSize(radiusKm)
        val loadsPosts = MapPublicationRules.loadsPublications(radiusKm)
        val cells = viewModelScope.async { density(center.latitude, center.longitude, radiusKm, size) }
        val framed = if (loadsPosts) viewModelScope.async { posts(center.latitude, center.longitude, radiusKm) } else null
        val servedCells = cells.await().getOrNull()
        val servedPosts = framed?.await()?.getOrNull()
        _state.update { current ->
            current.copy(
                cells = servedCells ?: current.cells,
                cellSize = if (servedCells != null) size else current.cellSize,
                posts = if (loadsPosts) servedPosts ?: current.posts else emptyList(),
                previews = if (servedPosts != null) previewsOf(servedPosts) else if (loadsPosts) current.previews else emptyMap(),
            )
        }
    }

    /** Le texte d'une ligne de la liste, dans la langue du lecteur (Prisme) : la traduction servie, sinon l'original. */
    private fun previewsOf(served: List<NearbyMapPost>): Map<String, String> {
        val prefs = preferences() ?: NoContentPreferences
        return served.mapNotNull { item -> item.post?.let { item.publication.id to it.displayContent(prefs) } }
            .filter { it.second.isNotBlank() }
            .toMap()
    }

    private object NoContentPreferences : LanguageResolver.ContentLanguagePreferences {
        override val systemLanguage: String? = null
        override val regionalLanguage: String? = null
        override val customDestinationLanguage: String? = null
    }

    private companion object {
        const val CALM_MILLIS = 400L
    }
}
