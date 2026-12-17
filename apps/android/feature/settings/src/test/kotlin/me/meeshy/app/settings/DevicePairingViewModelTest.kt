package me.meeshy.app.settings

import com.google.common.truth.Truth.assertThat
import java.time.Instant
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.e2ee.OwnDeviceGeneration
import me.meeshy.sdk.model.e2ee.EncryptedDevicePlatform
import me.meeshy.sdk.model.e2ee.OwnEncryptedDevice
import org.junit.After
import org.junit.Before
import org.junit.Test

/** Approuver mes autres appareils (#14617) : rien ne s'approuve sans le geste « Approuver » sur l'appareil nommé. */
@OptIn(ExperimentalCoroutinesApi::class)
class DevicePairingViewModelTest {
    private val dispatcher = StandardTestDispatcher()

    private fun device(id: Int, current: Boolean = false, registrationId: Int = 100 + id) = OwnEncryptedDevice(
        deviceId = id,
        registrationId = registrationId,
        platform = EncryptedDevicePlatform.IOS,
        label = null,
        enrolledAt = Instant.parse("2026-12-10T08:00:00Z"),
        lastSeenAt = Instant.parse("2026-12-15T09:30:00Z"),
        isCurrent = current,
    )

    @Before
    fun setUp() = Dispatchers.setMain(dispatcher)

    @After
    fun tearDown() = Dispatchers.resetMain()

    @Test
    fun `a read code only names a device, and approves nothing`() = runTest(dispatcher) {
        val linking = FakeOwnDeviceLinking()
        val vm = DevicePairingViewModel(linking)

        vm.scanned("code-2", expectedDeviceId = 2)
        advanceUntilIdle()

        assertThat(vm.state.value.pendingApproval?.deviceId).isEqualTo(2)
        assertThat(linking.approvals).isEmpty()
    }

    @Test
    fun `confirming approves the named device and shows it approved`() = runTest(dispatcher) {
        val linking = FakeOwnDeviceLinking()
        val vm = DevicePairingViewModel(linking)
        vm.scanned("code-2", expectedDeviceId = 2)
        advanceUntilIdle()

        vm.confirmApproval(requireNotNull(vm.state.value.pendingApproval))
        advanceUntilIdle()

        assertThat(linking.approvals).containsExactly(2)
        assertThat(vm.state.value.notice).isEqualTo(DevicePairingNotice.Approved(2))
        assertThat(vm.state.value.trustOf(device(2))).isEqualTo(DeviceTrust.APPROVED)
        assertThat(vm.state.value.busyDeviceId).isNull()
    }

    @Test
    fun `a cancelled confirmation can no longer approve`() = runTest(dispatcher) {
        val linking = FakeOwnDeviceLinking()
        val vm = DevicePairingViewModel(linking)
        vm.scanned("code-2", expectedDeviceId = 2)
        advanceUntilIdle()
        val presented = requireNotNull(vm.state.value.pendingApproval)

        vm.cancelApproval()
        vm.confirmApproval(presented)
        advanceUntilIdle()

        assertThat(linking.approvals).isEmpty()
    }

    @Test
    fun `a code of none of my devices says so`() = runTest(dispatcher) {
        val vm = DevicePairingViewModel(FakeOwnDeviceLinking())

        vm.scanned("https://meeshy.me", expectedDeviceId = 2)
        advanceUntilIdle()

        assertThat(vm.state.value.notice).isEqualTo(DevicePairingNotice.NoMatch)
        assertThat(vm.state.value.pendingApproval).isNull()
    }

    @Test
    fun `the code of another of my devices is refused from a device's sheet`() = runTest(dispatcher) {
        val vm = DevicePairingViewModel(FakeOwnDeviceLinking())

        vm.scanned("code-3", expectedDeviceId = 2)
        advanceUntilIdle()

        assertThat(vm.state.value.notice).isEqualTo(DevicePairingNotice.OtherDevice)
        assertThat(vm.state.value.pendingApproval).isNull()
    }

    @Test
    fun `offline is never read as an unknown code`() = runTest(dispatcher) {
        val vm = DevicePairingViewModel(FakeOwnDeviceLinking(isOffline = true))

        vm.scanned("code-2", expectedDeviceId = 2)
        advanceUntilIdle()

        assertThat(vm.state.value.notice).isEqualTo(DevicePairingNotice.ActionFailed)
    }

    @Test
    fun `the camera keeps seeing the code, which is read once`() = runTest(dispatcher) {
        val linking = FakeOwnDeviceLinking()
        val vm = DevicePairingViewModel(linking)

        repeat(3) { vm.scanned("code-2", expectedDeviceId = 2) }
        advanceUntilIdle()
        vm.scanned("code-2", expectedDeviceId = 2)
        advanceUntilIdle()

        assertThat(linking.candidateReads).isEqualTo(1)
    }

    @Test
    fun `a slot taken over by another installation does not inherit the approval`() = runTest(dispatcher) {
        val vm = DevicePairingViewModel(FakeOwnDeviceLinking(approvedNow = setOf(OwnDeviceGeneration(2, 102))))
        vm.refresh()
        advanceUntilIdle()

        assertThat(vm.state.value.trustOf(device(2))).isEqualTo(DeviceTrust.APPROVED)
        assertThat(vm.state.value.trustOf(device(2, registrationId = 999))).isEqualTo(DeviceTrust.PENDING)
        assertThat(vm.state.value.trustOf(device(1, current = true))).isEqualTo(DeviceTrust.THIS_DEVICE)
    }

    @Test
    fun `an unread approval is not guessed, and a failed reread keeps what was known`() = runTest(dispatcher) {
        val linking = FakeOwnDeviceLinking(approvedNow = setOf(OwnDeviceGeneration(2, 102)), isOffline = true)
        val vm = DevicePairingViewModel(linking)
        vm.refresh()
        advanceUntilIdle()
        assertThat(vm.state.value.trustOf(device(2))).isNull()

        linking.isOffline = false
        vm.refresh()
        advanceUntilIdle()
        linking.isOffline = true
        vm.refresh()
        advanceUntilIdle()

        assertThat(vm.state.value.trustOf(device(2))).isEqualTo(DeviceTrust.APPROVED)
    }

    @Test
    fun `my code is shown in twelve groups of five digits, and hidden again`() = runTest(dispatcher) {
        val vm = DevicePairingViewModel(FakeOwnDeviceLinking())

        vm.showCode(device(2))
        advanceUntilIdle()
        assertThat(vm.state.value.shownCode?.groups).isEqualTo(List(12) { "12345" })

        vm.hideCode()
        assertThat(vm.state.value.shownCode).isNull()
    }

    @Test
    fun `this phone shows itself no code`() = runTest(dispatcher) {
        val vm = DevicePairingViewModel(FakeOwnDeviceLinking())

        vm.showCode(device(1, current = true))
        advanceUntilIdle()

        assertThat(vm.state.value.shownCode).isNull()
    }

    @Test
    fun `revoking puts the device back to waiting`() = runTest(dispatcher) {
        val vm = DevicePairingViewModel(FakeOwnDeviceLinking(approvedNow = setOf(OwnDeviceGeneration(2, 102))))
        vm.refresh()
        advanceUntilIdle()

        vm.revoke(device(2))
        advanceUntilIdle()

        assertThat(vm.state.value.trustOf(device(2))).isEqualTo(DeviceTrust.PENDING)
        assertThat(vm.state.value.notice).isNull()
    }
}
