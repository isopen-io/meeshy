package me.meeshy.app.contacts.circles

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.ServedProfileDecor
import me.meeshy.sdk.model.ServedProfileDecorItem
import me.meeshy.sdk.model.StatusEntry
import me.meeshy.sdk.model.battery.BatteryReading
import me.meeshy.sdk.model.location.GeoPoint
import org.junit.After
import org.junit.Before
import org.junit.Test

/**
 * MOI SUR LA CARTE UNIFIÉE (#21929), iso `UnifiedMapViewModel.appeared` / `locateMe` et `UnifiedMapNotices` (iOS) : ma position
 * vient de l'appareil, jamais de `/relations/locations` ; l'ouverture ne demande jamais l'accès, seul « ma position » le fait ;
 * un accès refusé se dit par la bannière « Position non autorisée » et la carte marche sans lui.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class OwnMapPositionViewModelTest {
    private val dispatcher = StandardTestDispatcher()
    private val scope = TestScope(dispatcher)

    @Before fun setUp() { Dispatchers.setMain(dispatcher) }

    @After fun tearDown() { Dispatchers.resetMain() }

    private val paris = GeoPoint(48.8566, 2.3522)

    private class Device(var granted: Boolean, var fix: GeoPoint?) {
        var fixes = 0
    }

    private fun model(
        device: Device,
        user: MeeshyUser? = MeeshyUser(id = "me1", username = "talkieun", displayName = "Talkie Un", avatar = "a.jpg"),
        battery: () -> BatteryReading? = { null },
        statuses: suspend () -> List<StatusEntry> = { emptyList() },
    ) =
        OwnMapPositionViewModel(
            isGranted = { device.granted },
            freshFix = { device.fixes += 1; device.fix },
            currentUser = MutableStateFlow(user),
            readBattery = battery,
            readStatuses = statuses,
            clock = { 1_800_000_000_000L },
        )

    @Test
    fun `accès déjà accordé, l'ouverture pose mon épingle à la position relevée`() = scope.runTest {
        val vm = model(Device(granted = true, fix = paris))

        vm.appeared()
        advanceUntilIdle()

        assertThat(vm.state.value.point).isEqualTo(paris)
        assertThat(vm.state.value.isRefused).isFalse()
    }

    @Test
    fun `sans accès, l'ouverture ne relève rien et ne dit rien`() = scope.runTest {
        val device = Device(granted = false, fix = paris)
        val vm = model(device)

        vm.appeared()
        advanceUntilIdle()

        assertThat(vm.state.value.point).isNull()
        assertThat(vm.state.value.isRefused).isFalse()
        assertThat(device.fixes).isEqualTo(0)
    }

    @Test
    fun `ma position sans accès demande l'accès, rien d'autre`() = scope.runTest {
        val device = Device(granted = false, fix = paris)
        val vm = model(device)

        val asked = vm.locate()
        advanceUntilIdle()

        assertThat(asked).isEqualTo(OwnMapLocate.ASK_ACCESS)
        assertThat(device.fixes).isEqualTo(0)
    }

    @Test
    fun `l'accès refusé se dit par la bannière et la carte reste sans moi`() = scope.runTest {
        val vm = model(Device(granted = false, fix = paris))

        vm.accessResolved(granted = false)
        advanceUntilIdle()

        assertThat(vm.state.value.isRefused).isTrue()
        assertThat(vm.state.value.point).isNull()
        assertThat(vm.state.value.notices).containsExactly(UnifiedMapNotice.LOCATION_REFUSED)
    }

    @Test
    fun `l'accès accordé relève ma position et retire la bannière`() = scope.runTest {
        val device = Device(granted = false, fix = paris)
        val vm = model(device)
        vm.accessResolved(granted = false)
        advanceUntilIdle()

        device.granted = true
        vm.accessResolved(granted = true)
        advanceUntilIdle()

        assertThat(vm.state.value.point).isEqualTo(paris)
        assertThat(vm.state.value.isRefused).isFalse()
        assertThat(vm.state.value.notices).isEmpty()
    }

    @Test
    fun `ma position avec accès relève de nouveau et vole vers moi`() = scope.runTest {
        val device = Device(granted = true, fix = paris)
        val vm = model(device)

        val answer = vm.locate()
        advanceUntilIdle()

        assertThat(answer).isEqualTo(OwnMapLocate.LOCATING)
        assertThat(vm.state.value.point).isEqualTo(paris)
        assertThat(vm.state.value.flight).isEqualTo(1)
    }

    @Test
    fun `un relevé manqué garde la position déjà connue`() = scope.runTest {
        val device = Device(granted = true, fix = paris)
        val vm = model(device)
        vm.appeared()
        advanceUntilIdle()

        device.fix = null
        vm.locate()
        advanceUntilIdle()

        assertThat(vm.state.value.point).isEqualTo(paris)
    }

    @Test
    fun `mon visage vient du compte connecté, l'humeur se lit par mon identifiant`() = scope.runTest {
        val vm = model(Device(granted = true, fix = paris))
        advanceUntilIdle()

        assertThat(vm.state.value.face).isEqualTo(OwnMapFace(userId = "me1", name = "Talkie Un", avatarUrl = "a.jpg", moodEmoji = null))
    }

    @Test
    fun `mon visage porte le contour de mon compte, aucun quand je n'en ai pas (#26878)`() = scope.runTest {
        val ring = ServedProfileDecorItem(pack = "contours", item = "anneau")
        val me = MeeshyUser(id = "me1", username = "talkieun", profileDecor = ServedProfileDecor(avatarRing = ring))
        val dressed = model(Device(granted = true, fix = paris), me)
        val bare = model(Device(granted = true, fix = paris), me.copy(profileDecor = null))
        advanceUntilIdle()

        assertThat(dressed.state.value.face?.ring).isEqualTo(ring)
        assertThat(bare.state.value.face?.ring).isNull()
    }

    @Test
    fun `sans nom d'affichage, mon visage porte mon pseudo`() = scope.runTest {
        val vm = model(Device(granted = true, fix = paris), MeeshyUser(id = "me1", username = "talkieun"))
        advanceUntilIdle()

        assertThat(vm.state.value.face?.name).isEqualTo("talkieun")
    }

    @Test
    fun `ma batterie se lit sur l'appareil à l'ouverture, même sans accès à la position`() = scope.runTest {
        val vm = model(Device(granted = false, fix = null), battery = { BatteryReading(42, charging = false, lowPower = false) })

        vm.appeared()
        advanceUntilIdle()

        assertThat(vm.state.value.battery?.level).isEqualTo(42)
    }

    @Test
    fun `ma batterie se relit quand je reviens sur moi`() = scope.runTest {
        var level = 60
        val vm = model(Device(granted = true, fix = paris), battery = { BatteryReading(level, charging = false, lowPower = false) })
        vm.appeared()
        advanceUntilIdle()

        level = 55
        vm.locate()
        advanceUntilIdle()

        assertThat(vm.state.value.battery?.level).isEqualTo(55)
    }

    @Test
    fun `mon humeur vient de mon statut, lu à l'ouverture`() = scope.runTest {
        val vm = model(Device(granted = true, fix = paris), statuses = { listOf(StatusEntry(id = "s1", userId = "me1", moodEmoji = "😎")) })

        vm.appeared()
        advanceUntilIdle()

        assertThat(vm.state.value.face?.moodEmoji).isEqualTo("😎")
    }

    @Test
    fun `l'accès se lit en quatre états, demandable, refusé, en recherche, localisé`() = scope.runTest {
        val device = Device(granted = false, fix = null)
        val vm = model(device)
        vm.appeared()
        advanceUntilIdle()
        assertThat(vm.state.value.access).isEqualTo(OwnMapAccess.ASKABLE)

        vm.accessResolved(granted = false)
        advanceUntilIdle()
        assertThat(vm.state.value.access).isEqualTo(OwnMapAccess.REFUSED)

        device.granted = true
        vm.accessResolved(granted = true)
        advanceUntilIdle()
        assertThat(vm.state.value.access).isEqualTo(OwnMapAccess.LOCATING)

        device.fix = paris
        vm.locate()
        advanceUntilIdle()
        assertThat(vm.state.value.access).isEqualTo(OwnMapAccess.LOCATED)
    }
}
