package me.meeshy.app.contacts

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.appearance.AppearanceCatalogLoader
import me.meeshy.sdk.appearance.ServedAppearanceContractStore
import me.meeshy.sdk.friend.BlockActionCoordinator
import me.meeshy.sdk.friend.BlockFailure
import me.meeshy.sdk.location.PlaceGeocoder
import me.meeshy.sdk.location.awaitFreshLocationFix
import me.meeshy.sdk.model.PlaceCoarseNames
import me.meeshy.sdk.model.ServedProfileDecor
import me.meeshy.sdk.model.appearance.AppearanceCatalog
import me.meeshy.sdk.model.appearance.ProfileDecorResolver
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.relation.RelationLink
import me.meeshy.sdk.model.relation.RelationsConfig
import me.meeshy.sdk.model.relation.SharedLocationEntry
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import me.meeshy.sdk.relation.CirclesGateway
import me.meeshy.sdk.relation.SharedLocationsGateway
import me.meeshy.ui.component.FeedbackKind
import me.meeshy.ui.component.FeedbackToastRequest

/** Ce qui nourrit l'aperçu d'un ami — isolé pour que les tests le pilotent à la main. */
internal class FriendPreviewSources(
    val positions: StateFlow<Map<String, SharedLocationEntry>>,
    val myPosition: suspend () -> GeoPoint?,
    val coarseNames: suspend (GeoPoint) -> PlaceCoarseNames?,
    val links: suspend () -> List<RelationLink>?,
    val config: suspend () -> RelationsConfig?,
    val block: suspend (String) -> Unit,
    val blockFailures: Flow<BlockFailure>,
    /** Le catalogue des apparences (bannières, cadres), ce qui le charge, et ce qui demande un contrat qu'il n'a pas (K2). */
    val catalog: StateFlow<AppearanceCatalog?> = MutableStateFlow(null),
    val loadCatalog: suspend () -> Unit = {},
    val requestContract: (String) -> Unit = {},
)

/** Le lieu d'une position servie, nommé à la ville ou au quartier : jamais plus fin que ce que la personne partage. */
internal data class FriendPreviewPlace(val point: GeoPoint, val name: String)

/**
 * L'APERÇU D'UNE PERSONNE AU LONG PRESS (vue Amis v2 B1–B2, v3 K1–K2) : ce que l'aperçu montre et ce que son menu fait, lus une fois à
 * l'ouverture — sa position partagée (le magasin des positions), la mienne (seulement si l'accès est déjà accordé :
 * l'aperçu ne demande jamais rien), le nom du lieu, notre lien de cercle (« Voir notre cercle ») ; « Bloquer » passe par
 * le coordinateur unique, qui dit son échec.
 */
@HiltViewModel
class FriendPreviewViewModel internal constructor(private val sources: FriendPreviewSources) : ViewModel() {

    @Inject
    constructor(
        @ApplicationContext context: Context,
        sharedLocations: SharedLocationsGateway,
        geocoder: PlaceGeocoder,
        circles: CirclesGateway,
        blockActions: BlockActionCoordinator,
        appearance: AppearanceCatalogLoader,
        servedContracts: ServedAppearanceContractStore,
    ) : this(
        FriendPreviewSources(
            positions = sharedLocations.byUser,
            myPosition = {
                if (context.hasLocationAccess()) context.awaitFreshLocationFix()?.let { GeoPoint(it.latitude, it.longitude) } else null
            },
            coarseNames = { point -> geocoder.reverse(point)?.coarse },
            links = { circles.cachedLinks() },
            config = { circles.config() },
            block = { blockActions.block(it) },
            blockFailures = blockActions.failures,
            catalog = appearance.state,
            loadCatalog = { appearance.catalog() },
            requestContract = { servedContracts.request(it) },
        ),
    )

    /** Les positions qu'on me partage, par personne. */
    val positions: StateFlow<Map<String, SharedLocationEntry>> = sources.positions

    private val _me = MutableStateFlow<GeoPoint?>(null)

    /** Ma position, relevée à l'ouverture d'un aperçu si l'accès est déjà accordé ; `null` sinon. */
    val me: StateFlow<GeoPoint?> = _me.asStateFlow()

    private val _places = MutableStateFlow<Map<String, FriendPreviewPlace>>(emptyMap())

    /** Le lieu nommé de chaque personne dont un aperçu s'est ouvert, pour la position servie à ce moment-là. */
    internal val places: StateFlow<Map<String, FriendPreviewPlace>> = _places.asStateFlow()

    private val _links = MutableStateFlow<Map<String, RelationLink>>(emptyMap())

    /** Nos liens de cercle, par personne : « Voir notre cercle » n'existe que si le lien est connu. */
    val links: StateFlow<Map<String, RelationLink>> = _links.asStateFlow()

    private val _config = MutableStateFlow<RelationsConfig?>(null)
    val config: StateFlow<RelationsConfig?> = _config.asStateFlow()

    /** Le catalogue des apparences, chargé une fois : la bannière et le cadre de l'en-tête s'y résolvent (K2). */
    val catalog: StateFlow<AppearanceCatalog?> = sources.catalog

    private val _toasts = MutableSharedFlow<FeedbackToastRequest>(extraBufferCapacity = 8)

    /** Ce que l'aperçu dit après coup : le blocage parti ou son échec. */
    val toasts: SharedFlow<FeedbackToastRequest> = _toasts.asSharedFlow()

    /** Les personnes que j'ai bloquées depuis cet écran : seul leur échec se dit ici. */
    private val blocked = mutableSetOf<String>()

    init {
        viewModelScope.launch {
            sources.links()?.let { links -> _links.value = links.associateBy { it.userId } }
            _config.value = sources.config()
        }
        viewModelScope.launch {
            try {
                sources.loadCatalog()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // Sans catalogue, la carte garde son en-tête actuel : rien n'est inventé.
            }
        }
        viewModelScope.launch {
            sources.blockFailures.collect { failure ->
                if (failure.wasBlocking && failure.userId in blocked) _toasts.emit(FeedbackToastRequest(R.string.contacts_block_failed, FeedbackKind.Error))
            }
        }
    }

    /** Un aperçu s'ouvre : ma position (sans rien demander) et le nom du lieu où la personne se trouve. */
    fun opened(userId: String) {
        viewModelScope.launch { sources.myPosition()?.let { _me.value = it } }
        val entry = positions.value[userId] ?: return
        val point = GeoPoint(entry.latitude, entry.longitude)
        if (_places.value[userId]?.point == point) return
        viewModelScope.launch {
            val names = sources.coarseNames(point) ?: return@launch
            // Une position partagée à la ville n'a pas de quartier : le nommer prêterait une finesse qu'elle n'a pas.
            val name = (if (entry.precision == SharedLocationPrecision.CITY) names.locality else names.subLocality ?: names.locality)
                ?.takeIf { it.isNotBlank() } ?: return@launch
            _places.update { it + (userId to FriendPreviewPlace(point, name)) }
        }
    }

    /** Un décor adressé par contrat que le catalogue ne peint pas encore se demande ; il se repeint à son arrivée. */
    fun requestDecor(decor: ServedProfileDecor) {
        val current = catalog.value ?: return
        ProfileDecorResolver.missingContracts(decor, current).forEach(sources.requestContract)
    }

    /** « Bloquer », confirmé : le geste part par la file durable ; un échec immédiat ou final se dit. */
    fun block(userId: String) {
        if (userId.isBlank()) return
        blocked += userId
        viewModelScope.launch {
            try {
                sources.block(userId)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                _toasts.emit(FeedbackToastRequest(R.string.contacts_block_failed, FeedbackKind.Error))
                return@launch
            }
            _toasts.emit(FeedbackToastRequest(R.string.contacts_block_done, FeedbackKind.Success))
        }
    }
}

private fun Context.hasLocationAccess(): Boolean =
    listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
        .any { ContextCompat.checkSelfPermission(this, it) == PackageManager.PERMISSION_GRANTED }
