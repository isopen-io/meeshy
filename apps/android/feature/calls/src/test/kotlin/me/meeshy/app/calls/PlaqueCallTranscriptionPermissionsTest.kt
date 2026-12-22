package me.meeshy.app.calls

import android.Manifest
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.calls.R
import me.meeshy.sdk.model.call.CallPlaqueKind
import me.meeshy.sdk.model.call.TranscriptionPermissionRoute
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.speech.TranscriptionPermission
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * #24381 — the request to transcribe my voice lands on THE PLAQUE with the words of iOS
 * (`CallPlaque.transcriptionPermission()`), its answer reaches the controller, the end of the call withdraws it
 * without answering, and the permission reads RECORD_AUDIO (Android has no separate speech permission).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PlaqueCallTranscriptionPermissionsTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val clock = object : CallClock {
        override fun nowMs(): Long = 1_763_700_000_000L
        override fun elapsedMs(): Long = 10_000L
    }
    private val bus = CallToastBus(clock)
    private val door = CallMicrophoneDoor()
    private val permissions = PlaqueCallTranscriptionPermissions(context, bus, door)

    @Test
    fun `the request lands on the plaque with the words of iOS, and the answer reaches whoever asked`() {
        val answers = mutableListOf<Boolean>()

        permissions.ask { answers += it }

        val plaque = bus.plaques.value.current
        assertThat(plaque?.id).isEqualTo(TranscriptionPermissionRoute.PLAQUE_ID)
        assertThat(plaque?.text).isEqualTo(context.getString(R.string.call_transcription_permission_peer))
        assertThat(plaque?.kind).isEqualTo(
            CallPlaqueKind.Request(
                accept = context.getString(R.string.call_transcription_permission_accept),
                decline = context.getString(R.string.call_transcription_permission_decline),
            ),
        )

        bus.answer(TranscriptionPermissionRoute.PLAQUE_ID, accepted = false)

        assertThat(answers).containsExactly(false)
        assertThat(bus.plaques.value.current).isNull()
    }

    @Test
    fun `withdrawing the request closes the plaque without answering`() {
        val answers = mutableListOf<Boolean>()
        permissions.ask { answers += it }

        permissions.cancelAsk()
        bus.answer(TranscriptionPermissionRoute.PLAQUE_ID, accepted = true)

        assertThat(bus.plaques.value.current).isNull()
        assertThat(answers).isEmpty()
    }

    @Test
    fun `the permission is the one of the microphone`() {
        val application = shadowOf(RuntimeEnvironment.getApplication())

        application.denyPermissions(Manifest.permission.RECORD_AUDIO)
        assertThat(permissions.read()).isEqualTo(TranscriptionPermission.NOT_DETERMINED)

        application.grantPermissions(Manifest.permission.RECORD_AUDIO)
        assertThat(permissions.read()).isEqualTo(TranscriptionPermission.AUTHORIZED)
    }

    @Test
    fun `the system request opens the microphone door of the call screen, then reads what it left`() = runTest {
        val application = shadowOf(RuntimeEnvironment.getApplication())
        application.denyPermissions(Manifest.permission.RECORD_AUDIO)
        var opened = 0
        door.lend {
            opened++
            application.grantPermissions(Manifest.permission.RECORD_AUDIO)
            true
        }

        assertThat(permissions.requestSystem()).isEqualTo(TranscriptionPermission.AUTHORIZED)
        assertThat(opened).isEqualTo(1)
    }

    @Test
    fun `a door closed without the microphone leaves the permission where it was`() = runTest {
        shadowOf(RuntimeEnvironment.getApplication()).denyPermissions(Manifest.permission.RECORD_AUDIO)
        door.lend { false }

        assertThat(permissions.requestSystem()).isEqualTo(TranscriptionPermission.NOT_DETERMINED)
    }

    @Test
    fun `a microphone already granted opens no door`() = runTest {
        shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(Manifest.permission.RECORD_AUDIO)
        var opened = 0
        door.lend { opened++; true }

        assertThat(permissions.requestSystem()).isEqualTo(TranscriptionPermission.AUTHORIZED)
        assertThat(opened).isEqualTo(0)
    }
}
