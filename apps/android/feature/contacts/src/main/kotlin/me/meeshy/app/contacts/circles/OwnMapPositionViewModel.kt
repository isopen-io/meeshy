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
import me.meeshy.sdk.model.battery.BatteryReading
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.session.SessionRepository

/** Une bannière de la carte unifiée, iso `UnifiedMapNotice` (iOS). */
enum class UnifiedMapNotice { LOCATION_REFUSED }

/** Ce que « ma position » répond : demander l'accès (l'hôte lance la demande système), ou relever. */
enum class OwnMapLocate { ASK_ACCESS, LOCATING }

/** Mon visage sur la carte : l'avatar complet ; l'humeur se lit par [userId] dans le chrome social, comme partout. */
data class OwnMapFace(val userId: String, val name: String, val avatarUrl: String?)

/** Moi sur la carte : où l'appareil me place, si l'accès est refusé, mon visage, et le jeton du vol vers moi. */
data class OwnMapPositionState(
    val point: GeoPoint? = null,
    val isRefused: Boolean = false,
    val face: OwnMapFace? = null,
    val flight: Int = 0,
    val battery: BatteryReading? = null,
) {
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
) : ViewModel() {

    @Inject
    constructor(@ApplicationContext context: Context, session: SessionRepository, battery: DeviceBatteryReader) : this(
        isGranted = { context.hasLocationAccess() },
        freshFix = { context.awaitFreshLocationFix()?.let { GeoPoint(it.latitude, it.longitude) } },
        currentUser = session.currentUser,
        readBattery = battery::read,
    )

    private val located = MutableStateFlow(OwnMapPositionState())

    val state: StateFlow<OwnMapPositionState> = combine(located, currentUser) { position, user ->
        position.copy(face = user?.let { OwnMapFace(it.id, it.displayName?.takeIf(String::isNotBlank) ?: it.username, it.avatar) })
    }.stateIn(viewModelScope, SharingStarted.Eagerly, OwnMapPositionState())

    /** À l'ouverture : relève ma position si l'accès est déjà accordé ; ne demande jamais rien. */
    fun appeared() {
        rereadBattery()
        if (isGranted()) relocate(flies = false)
    }

    /** « Ma position » : sans accès, l'hôte le demande ; avec, on relève et la carte vole vers moi. */
    fun locate(): OwnMapLocate {
        rereadBattery()
        if (!isGranted()) return OwnMapLocate.ASK_ACCESS
        relocate(flies = true)
        return OwnMapLocate.LOCATING
    }

    /** La réponse de la demande système. */
    fun accessResolved(granted: Boolean) {
        if (!granted) {
            located.value = located.value.copy(isRefused = true)
            return
        }
        located.value = located.value.copy(isRefused = false)
        relocate(flies = true)
    }

    /** Ma batterie, lue sur l'APPAREIL : elle ne dépend ni de l'accès à la position ni de ce que le serveur sert. */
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
