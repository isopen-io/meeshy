package me.meeshy.app.calls

import android.content.Intent
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.flow.MutableStateFlow
import me.meeshy.sdk.call.CallRecordingController
import me.meeshy.sdk.model.call.CallRecordingPhase
import me.meeshy.sdk.model.call.CallRecordingState
import org.junit.After
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** #24265 — Accepter et Refuser de la notification : répondent à la demande en cours, jamais à une demande close ou autre. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CallRecordingConsentReceiverTest {
    private val original = CallRecordingConsentReceiver.controllerProvider

    @After
    fun restore() {
        CallRecordingConsentReceiver.controllerProvider = original
    }

    private fun controller(phase: CallRecordingPhase): CallRecordingController = mockk<CallRecordingController>(relaxed = true).also {
        every { it.state } returns MutableStateFlow(CallRecordingState(phase = phase))
        CallRecordingConsentReceiver.controllerProvider = { _ -> it }
    }

    private fun receive(action: String, recordingId: String) = CallRecordingConsentReceiver().onReceive(
        RuntimeEnvironment.getApplication(),
        Intent(action).putExtra(CallRecordingConsentNotification.EXTRA_RECORDING_ID, recordingId),
    )

    private fun pending(recordingId: String) = CallRecordingPhase.Pending("c1", recordingId, "u", mine = false, mustAnswer = true)

    @Test
    fun `Accepter repond oui a la demande en cours`() {
        val controller = controller(pending("r1"))
        receive(CallRecordingConsentNotification.ACTION_ACCEPT, "r1")
        verify(exactly = 1) { controller.answer(true) }
    }

    @Test
    fun `Refuser repond non a la demande en cours`() {
        val controller = controller(pending("r1"))
        receive(CallRecordingConsentNotification.ACTION_REFUSE, "r1")
        verify(exactly = 1) { controller.answer(false) }
    }

    @Test
    fun `une action sur une demande close ne repond rien`() {
        val controller = controller(CallRecordingPhase.Idle)
        receive(CallRecordingConsentNotification.ACTION_ACCEPT, "r1")
        verify(exactly = 0) { controller.answer(any()) }
    }

    @Test
    fun `une action sur une autre demande ne repond rien`() {
        val controller = controller(pending("r2"))
        receive(CallRecordingConsentNotification.ACTION_ACCEPT, "r1")
        verify(exactly = 0) { controller.answer(any()) }
    }
}
