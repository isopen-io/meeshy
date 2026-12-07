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
import me.meeshy.sdk.model.relation.MapZone
import me.meeshy.sdk.model.relation.MapZonePin
import me.meeshy.sdk.model.relation.MapZonePins
import me.meeshy.sdk.model.relation.MapZones
import me.meeshy.sdk.model.relation.PublicationKind
import me.meeshy.sdk.model.relation.SharedLocationBounds
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import me.meeshy.sdk.model.relation.UnifiedMapZonePlace
import me.meeshy.sdk.model.relation.UnifiedMapFrameKey
import me.meeshy.sdk.network.NetworkMonitor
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
    val zone: MapZone? = null,
    val zonePosts: List<NearbyMapPost> = emptyList(),
    /** La dernière demande du cadre a échoué : la carte garde ce qu'elle montrait et le dit (#22649, E4). */
    val failed: Boolean = false,
    /** L'appareil est hors ligne : rien ne part, la carte le dit (#22649, E2). */
    val isOffline: Boolean = false,
    /** Le lieu de la zone ouverte, à la maille de sa cellule (#22680) : il remplace « Dans cette zone » dès qu'il est connu. */
    val zonePlace: String? = null,
) {
    val showsDensity: Boolean get() = MapPublicationRules.showsDensity(mode, radiusKm ?: 0.0)

    private val loads: Boolean get() = radiusKm?.let { MapPublicationRules.loadsPublications(mode, it) } ?: false

    /** Une épingle par zone, avec son nombre : le mode épingles sur une vue large (#21599). */
    val zonePins: List<MapZonePin>
        get() = if (radiusKm != null && MapPublicationRules.showsZonePins(mode, radiusKm)) MapZonePins.shown(cells, enabled) else emptyList()

    /** Les publications de la zone ouverte : celles de sa cellule, pour les types allumés (#21598). */
    val zoneListed: List<MapListedPublication>
        get() {
            val open = zone ?: return emptyList()
            return MapPublicationRules.listed(open.publications(zonePosts.map { it.publication }, enabled), open.center, enabled)
        }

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
 * LA COUCHE PUBLICATIONS DE LA CARTE, SUR ANDROID (#21570, #21598, #21599, #21600) — iso `UnifiedMapViewModel` (iOS).
 * La densité, mode par défaut, se peint ; sous 5 km, les publications du cadre se demandent et leurs épingles paraissent
 * par-dessus. Le mode épingles ne peint aucune nappe : une à une sous 5 km, une par zone au-delà. La liste lit le cadre à
 * toute échelle. Toucher une zone l'ouvre toujours. Chaque cadre attend un temps de calme : un glisser ne fait pas une
 * requête par image. Un échec garde ce que la carte montrait : jamais une carte vidée par une panne.
 */
@HiltViewModel
class MapPublicationsViewModel internal constructor(
    private val density: suspend (Double, Double, Double, NearbyDensityCellSize) -> NetworkResult<List<NearbyDensityCell>>,
    private val posts: suspend (Double, Double, Double) -> NetworkResult<List<NearbyMapPost>>,
    private val calmMillis: Long,
    private val preferences: () -> LanguageResolver.ContentLanguagePreferences? = { null },
    private val online: StateFlow<Boolean> = MutableStateFlow(true),
    private val memory: UnifiedMapDensityMemory = UnifiedMapDensityMemory.NONE,
    private val placeName: suspend (GeoPoint, SharedLocationPrecision) -> String? = { _, _ -> null },
) : ViewModel() {

    @Inject
    constructor(
        repository: PostRepository,
        session: SessionRepository,
        network: NetworkMonitor,
        memory: SessionDensityMemory,
        places: UnifiedMapPlaceNames,
    ) : this(
        density = { lat, lng, radius, size -> repository.nearbyDensity(lat, lng, radius, size) },
        posts = { lat, lng, radius -> repository.nearbyMapPosts(lat, lng, radius) },
        calmMillis = CALM_MILLIS,
        preferences = { session.currentUser.value },
        online = network.isOnline,
        memory = memory,
        placeName = places::name,
    )

    private val _state = MutableStateFlow(MapPublicationsState().painted(memory.latest()))
    val state: StateFlow<MapPublicationsState> = _state.asStateFlow()

    private var pending: Job? = null
    private var zoneJob: Job? = null
    private var placeJob: Job? = null

    init {
        viewModelScope.launch {
            online.collect { isOnline ->
                val wasOffline = _state.value.isOffline
                _state.update { it.copy(isOffline = !isOnline) }
                if (isOnline && wasOffline) retry()
            }
        }
    }

    fun frameChanged(bounds: SharedLocationBounds?) {
        val frame = bounds ?: return
        val radiusKm = MapPublicationRules.radiusKm(frame)
        val center = MapPublicationRules.center(frame)
        val known = memory.grid(UnifiedMapFrameKey.of(center, radiusKm))
        _state.update { it.copy(center = center, radiusKm = radiusKm).painted(known) }
        pending?.cancel()
        pending = viewModelScope.launch {
            delay(calmMillis)
            load(center, radiusKm)
        }
    }

    /** Le mode suivant ; la liste demande les publications du cadre dès qu'on y passe, à toute échelle (#21600). */
    fun cycleMode() {
        chooseMode(_state.value.mode.next)
    }

    /** Un mode choisi d'un coup (Ctrl+1/2/3, #22683) : il charge comme le bouton qui fait tourner les modes. */
    fun chooseMode(mode: MapPublicationMode) {
        val before = _state.value
        val after = before.copy(mode = mode)
        _state.value = after
        val center = after.center ?: return
        val radiusKm = after.radiusKm ?: return
        val loadedBefore = MapPublicationRules.loadsPublications(before.mode, radiusKm)
        if (MapPublicationRules.loadsPublications(after.mode, radiusKm) && !loadedBefore) {
            pending?.cancel()
            pending = viewModelScope.launch { load(center, radiusKm) }
        }
    }

    /**
     * Un toucher sur la carte : la zone peinte dessous s'ouvre, comptée ou non ; ailleurs, rien. Rend `true` quand une zone
     * s'est ouverte : l'écran passe alors côté publications (`UnifiedMapTouch.DENSE_ZONE`), sinon le focus ne change pas.
     */
    fun touchedMap(point: GeoPoint): Boolean {
        val current = _state.value
        val size = current.cellSize ?: return false
        if (!current.showsDensity) return false
        val cell = MapZones.hit(point, current.cells, size, current.enabled) ?: return false
        openZone(MapZone(cell, size))
        return true
    }

    /** « Réessayer », et le retour du réseau : le cadre courant se redemande sans attendre le calme. */
    fun retry() {
        val current = _state.value
        val center = current.center ?: return
        val radiusKm = current.radiusKm ?: return
        pending?.cancel()
        pending = viewModelScope.launch { load(center, radiusKm) }
    }

    /** Le mode retenu à la dernière ouverture (#22645) : il s'applique avant le premier cadre, qui charge en conséquence. */
    fun restoreMode(mode: MapPublicationMode) {
        _state.update { it.copy(mode = mode) }
    }

    /** Une épingle de zone : sa zone s'ouvre, sans garde sur son compte. */
    fun touchedZonePin(pin: MapZonePin) {
        val size = _state.value.cellSize ?: return
        openZone(MapZone(pin.cell, size))
    }

    /** Ouvre la feuille d'une zone et liste ses publications : un rayon qui couvre la cellule, puis la cellule seule. */
    fun openZone(zone: MapZone) {
        _state.update { it.copy(zone = zone, zonePosts = emptyList(), zonePlace = null) }
        name(zone)
        zoneJob?.cancel()
        zoneJob = viewModelScope.launch {
            val served = posts(zone.center.latitude, zone.center.longitude, zone.radiusKm).getOrNull() ?: return@launch
            _state.update { current ->
                if (current.zone != zone) current else current.copy(zonePosts = served, previews = current.previews + previewsOf(served))
            }
        }
    }

    fun closeZone() {
        zoneJob?.cancel()
        zoneJob = null
        placeJob?.cancel()
        placeJob = null
        _state.update { it.copy(zone = null, zonePosts = emptyList(), zonePlace = null) }
    }

    /** Le lieu de la zone, à la maille de sa cellule ; une région ne se nomme pas, un nom tardif ne nomme que sa zone. */
    private fun name(zone: MapZone) {
        placeJob?.cancel()
        val precision = UnifiedMapZonePlace.namingPrecision(zone.cellSize) ?: return
        placeJob = viewModelScope.launch {
            val place = placeName(zone.center, precision) ?: return@launch
            _state.update { current -> if (current.zone != zone) current else current.copy(zonePlace = place) }
        }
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
        if (!online.value) return
        val size = MapPublicationRules.cellSize(radiusKm)
        val loadsPosts = MapPublicationRules.loadsPublications(_state.value.mode, radiusKm)
        val requested = MapPublicationRules.requestedRadiusKm(radiusKm)
        val cells = viewModelScope.async { density(center.latitude, center.longitude, requested, size) }
        val framed = if (loadsPosts) viewModelScope.async { posts(center.latitude, center.longitude, requested) } else null
        val servedCells = cells.await().getOrNull()
        val servedPosts = framed?.await()?.getOrNull()
        if (servedCells != null) memory.keep(UnifiedMapFrameKey.of(center, radiusKm), MapDensityGrid(servedCells, size))
        _state.update { current ->
            current.copy(
                failed = servedCells == null || (framed != null && servedPosts == null),
                cells = servedCells ?: current.cells,
                cellSize = if (servedCells != null) size else current.cellSize,
                posts = if (loadsPosts) servedPosts ?: current.posts else emptyList(),
                previews = (if (servedPosts != null) previewsOf(servedPosts) else if (loadsPosts) current.previews else emptyMap()) +
                    previewsOf(current.zonePosts),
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

/** Peint une densité déjà connue (mémoire de session) : cache d'abord, le réseau revalide après. */
private fun MapPublicationsState.painted(grid: MapDensityGrid?): MapPublicationsState =
    grid?.let { copy(cells = it.cells, cellSize = it.cellSize) } ?: this
