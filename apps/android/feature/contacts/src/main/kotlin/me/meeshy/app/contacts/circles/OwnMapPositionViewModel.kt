package me.meeshy.app.contacts.circles

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import me.meeshy.sdk.battery.DeviceBatteryReader
import me.meeshy.sdk.location.awaitFreshLocationFix
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.ServedProfileDecorItem
import me.meeshy.sdk.model.StatusEntry
import me.meeshy.sdk.model.battery.BatteryReading
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.status.StatusFeedMode
import me.meeshy.sdk.status.StatusRepository

/** Une bannière de la carte unifiée, iso `UnifiedMapNotice` (iOS). */
enum class UnifiedMapNotice { LOCATION_REFUSED }

/** Ce que « ma position » répond : demander l'accès (l'hôte lance la demande système), ou relever. */
enum class OwnMapLocate { ASK_ACCESS, LOCATING }

/**
 * Mon visage sur la carte : l'avatar complet, mon humeur (celle de mon statut vivant ; `null`, aucune) et mon contour équipé
 * (#26878), lu de mon compte sur l'appareil : rien ne part, les autres gardent celui que mon profil leur sert déjà.
 */
data class OwnMapFace(
    val userId: String,
    val name: String,
    val avatarUrl: String?,
    val moodEmoji: String?,
    val ring: ServedProfileDecorItem? = null,
)

/** Moi sur la carte : où l'appareil me place, si l'accès est refusé, mon visage, et le jeton du vol vers moi. */
data class OwnMapPositionState(
    val point: GeoPoint? = null,
    val isRefused: Boolean = false,
    val face: OwnMapFace? = null,
    val flight: Int = 0,
    val battery: BatteryReading? = null,
    val isGranted: Boolean = false,
    val moodEmoji: String? = null,
) {
    /** L'un des quatre états d'iOS (#22230), pour ma carte de configuration. */
    val access: OwnMapAccess get() = OwnMapAccess.of(granted = isGranted, refused = isRefused, hasPosition = point != null)

    val notices: List<UnifiedMapNotice> get() = if (isRefused) listOf(UnifiedMapNotice.LOCATION_REFUSED) else emptyList()
}

/**
 * MOI SUR LA CARTE UNIFIÉE (#21929), iso `UnifiedMapViewModel.appeared` / `locateMe` (iOS). Ma position vient de l'APPAREIL,
 * jamais de `/relations/locations` : l'ouverture la relève quand l'accès est déjà accordé et ne le demande jamais ; seul le
 * bouton « ma position » (ou le toucher de moi au rail) le demande. Refusé, la bannière le dit et la carte marche sans moi.
 */
@HiltViewModel
class OwnMapPositionViewModel internal constructor(
    private val isGranted: () -> Boolean,
    private val freshFix: suspend () -> GeoPoint?,
    currentUser: StateFlow<MeeshyUser?>,
    private val readBattery: () -> BatteryReading?,
    private val readStatuses: suspend () -> List<StatusEntry>,
    private val clock: () -> Long,
) : ViewModel() {

    @Inject
    constructor(
        @ApplicationContext context: Context,
        session: SessionRepository,
        battery: DeviceBatteryReader,
        statuses: StatusRepository,
    ) : this(
        isGranted = { context.hasLocationAccess() },
        freshFix = { context.awaitFreshLocationFix()?.let { GeoPoint(it.latitude, it.longitude) } },
        currentUser = session.currentUser,
        readBattery = battery::read,
        readStatuses = { (statuses.list(StatusFeedMode.FRIENDS) as? NetworkResult.Success)?.data?.statuses.orEmpty() },
        clock = System::currentTimeMillis,
    )

    private val located = MutableStateFlow(OwnMapPositionState())

    private val statuses = MutableStateFlow<List<StatusEntry>>(emptyList())

    val state: StateFlow<OwnMapPositionState> = combine(located, currentUser, statuses) { position, user, served ->
        val mood = user?.let { OwnMood.of(served, it.id, clock()) }
        position.copy(
            moodEmoji = mood,
            face = user?.let {
                OwnMapFace(it.id, it.displayName?.takeIf(String::isNotBlank) ?: it.username, it.avatar, mood, it.servedDecor.avatarRing)
            },
        )
    }.stateIn(viewModelScope, SharingStarted.Eagerly, OwnMapPositionState())

    /** À l'ouverture : relève ma position si l'accès est déjà accordé ; ne demande jamais rien. */
    fun appeared() {
        rereadBattery()
        viewModelScope.launch { statuses.value = readStatuses() }
        if (rereadAccess()) relocate(flies = false)
    }

    /** « Ma position » : sans accès, l'hôte le demande ; avec, on relève et la carte vole vers moi. */
    fun locate(): OwnMapLocate {
        rereadBattery()
        if (!rereadAccess()) return OwnMapLocate.ASK_ACCESS
        relocate(flies = true)
        return OwnMapLocate.LOCATING
    }

    /** La réponse de la demande système. */
    fun accessResolved(granted: Boolean) {
        if (!granted) {
            located.value = located.value.copy(isRefused = true, isGranted = false)
            return
        }
        located.value = located.value.copy(isRefused = false, isGranted = true)
        relocate(flies = true)
    }

    /** Ma batterie, lue sur l'APPAREIL : elle ne dépend ni de l'accès à la position ni de ce que le serveur sert. */
    private fun rereadAccess(): Boolean {
        val granted = isGranted()
        located.value = located.value.copy(isGranted = granted)
        return granted
    }

    private fun rereadBattery() {
        located.value = located.value.copy(battery = readBattery() ?: located.value.battery)
    }

    private fun relocate(flies: Boolean) {
        viewModelScope.launch {
            val fix = freshFix() ?: return@launch
            val current = located.value
            located.value = current.copy(point = fix, isRefused = false, flight = if (flies) current.flight + 1 else current.flight)
        }
    }
}

private fun Context.hasLocationAccess(): Boolean =
    listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
        .any { ContextCompat.checkSelfPermission(this, it) == PackageManager.PERMISSION_GRANTED }
