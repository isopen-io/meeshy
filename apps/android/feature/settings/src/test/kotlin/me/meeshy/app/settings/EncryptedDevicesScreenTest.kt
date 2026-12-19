package me.meeshy.app.settings

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import me.meeshy.sdk.e2ee.OwnDeviceGeneration
import me.meeshy.sdk.e2ee.OwnEncryptedDevicesProviding
import me.meeshy.sdk.model.e2ee.EncryptedDevicePlatform
import me.meeshy.sdk.model.e2ee.OwnEncryptedDevice
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.time.Instant

/** Ce que TalkBack et le doigt trouvent sur « Mes appareils chiffrés » (#13014). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class EncryptedDevicesScreenTest {

    @get:Rule
    val compose = createComposeRule()

    private val tablet = OwnEncryptedDevice(
        deviceId = 2,
        registrationId = 102,
        platform = EncryptedDevicePlatform.IOS,
        label = null,
        enrolledAt = Instant.parse("2026-10-20T08:00:00Z"),
        lastSeenAt = Instant.parse("2026-10-25T09:30:00Z"),
        isCurrent = false,
    )
    private val laptop = tablet.copy(deviceId = 3, platform = EncryptedDevicePlatform.MACOS, label = "Bureau", isCurrent = true)

    private class Served(private val list: List<OwnEncryptedDevice>) : OwnEncryptedDevicesProviding {
        override val devices: StateFlow<List<OwnEncryptedDevice>?> = MutableStateFlow(list)
        override suspend fun refresh(): NetworkResult<List<OwnEncryptedDevice>> = NetworkResult.Success(list)
        override suspend fun retire(device: OwnEncryptedDevice): NetworkResult<Unit> = NetworkResult.Success(Unit)
    }

    private fun show(devices: List<OwnEncryptedDevice>, linking: FakeOwnDeviceLinking = FakeOwnDeviceLinking()) {
        val viewModel = EncryptedDevicesViewModel(Served(devices))
        val pairing = DevicePairingViewModel(linking)
        compose.setContent { MeeshyTheme { EncryptedDevicesScreen(onBack = {}, viewModel = viewModel, pairing = pairing) } }
        compose.waitForIdle()
    }

    @Test
    fun `a device of mine not approved yet says so, and its sheet offers both ways`() {
        show(listOf(laptop, tablet))

        compose.onNodeWithText("Awaiting approval", substring = true).performClick()
        compose.waitForIdle()

        compose.onNodeWithText("Scan its code").assertExists()
        compose.onNodeWithText("Show my code").assertExists()
        compose.onNodeWithText("Stop approving").assertDoesNotExist()
    }

    @Test
    fun `an approved device no longer asks for its code and can stop being approved`() {
        show(listOf(tablet), FakeOwnDeviceLinking(approvedNow = setOf(OwnDeviceGeneration(2, 102))))

        compose.onNodeWithText("Approved", substring = true).performClick()
        compose.waitForIdle()

        compose.onNodeWithText("Scan its code").assertDoesNotExist()
        // La feuille modale de Robolectric sort de sa fenêtre : le doigt simulé la manque, l'action du bouton non.
        compose.onNodeWithText("Stop approving").performSemanticsAction(SemanticsActions.OnClick)
        compose.waitForIdle()
        compose.onNodeWithText("Stop approving “iOS device 2”?").assertExists()
    }

    @Test
    fun `how to approve is explained only while a device waits for it`() {
        val explanation = "Your encrypted messages only reach approved devices. To approve one, scan its code here, then do the reverse."
        show(listOf(laptop))

        compose.onNodeWithText(explanation).assertDoesNotExist()
    }

    @Test
    fun `an unnamed device is named by its platform and number, and removing it asks first`() {
        show(listOf(tablet))

        compose.onNodeWithText("iOS device 2").assertExists()
        compose.onNodeWithContentDescription("Remove iOS device 2").performClick()
        compose.waitForIdle()

        compose.onNodeWithText("Remove this device?").assertExists()
    }

    @Test
    fun `the device of this session is marked and offers no removal`() {
        show(listOf(laptop))

        compose.onNodeWithText("Bureau").assertExists()
        compose.onNodeWithText("This device").assertExists()
        compose.onNodeWithContentDescription("Remove Bureau").assertDoesNotExist()
    }

    @Test
    fun `no device is an empty state`() {
        show(emptyList())

        compose.onNodeWithText("No encrypted device: it shows up here once Meeshy turns encryption on there.").assertExists()
    }

    @Test
    fun `the screen says what it is and each row shows when it was added and last used`() {
        show(listOf(tablet))

        compose.onNodeWithText("The devices that read your end-to-end encrypted conversations. Remove a lost one.").assertExists()
        compose.onNodeWithText("Added", substring = true).assertExists()
        compose.onNodeWithText("Last used:", substring = true).assertExists()
    }

    @Test
    fun `the current device says so`() {
        show(listOf(laptop))

        compose.onNodeWithText("This device", substring = true).assertExists()
    }
}
