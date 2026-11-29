package me.meeshy.app.calls

import android.graphics.Bitmap
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import com.google.common.truth.Truth.assertThat
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.StandardTestDispatcher
import me.meeshy.sdk.model.call.montage.CallCaptureLook
import me.meeshy.sdk.model.call.montage.CallCaptureScene
import me.meeshy.sdk.model.call.montage.CallCaptureSubject
import me.meeshy.sdk.model.call.montage.CallModeGestureRule
import me.meeshy.sdk.model.call.montage.CallMontageStyle
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.webrtc.VideoTrack

/**
 * #20844 — le chrono du film de montage lit l'horloge du contrôleur, et elle seule : ni l'heure murale (M5,
 * `System.currentTimeMillis() - startedAtMillis`), ni la lecture de la première composition quand la source change.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CallCaptureRecordingChronoTest {
    @get:Rule val rule = createComposeRule()

    private val commentLine = Regex("""^\s*(//|\*|/\*)""")

    private fun montageCaptureCode(): String = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "src/main/kotlin/me/meeshy/app/calls/CallMontageCapture.kt") }
        .first { it.exists() }
        .readLines()
        .filterNot { commentLine.containsMatchIn(it) }
        .joinToString("\n")

    @Test
    fun `the chrono shows the elapsed time it is given, never the wall clock minus the anchor`() {
        rule.setContent {
            MeeshyTheme {
                val elapsed by rememberRecordingElapsed(startedAtMillis = 1L, elapsedMillis = { 65_000L })
                Text(CallModeGestureRule.clock(elapsed))
            }
        }

        rule.onNodeWithText("1:05").assertExists()
    }

    @Test
    fun `the chrono follows a new elapsed source without restarting`() {
        var source by mutableStateOf<() -> Long>({ 5_000L })
        rule.setContent {
            MeeshyTheme {
                val elapsed by rememberRecordingElapsed(startedAtMillis = 1L, elapsedMillis = source)
                Text(CallModeGestureRule.clock(elapsed))
            }
        }
        rule.onNodeWithText("0:05").assertExists()

        source = { 70_000L }
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(1_100)

        rule.onNodeWithText("1:10").assertExists()
    }

    @Test
    fun `while filming, the layer chrono reads the controller clock`() {
        var reads = 0
        val controller = CallCaptureController(
            frames = SilentFrames,
            painter = { _, _, _, _ -> null },
            saver = RefusingSaver,
            recorders = { OpenRecorder },
            scope = CoroutineScope(StandardTestDispatcher()),
            clock = { reads += 1; 50_000L + reads * 1_000L },
            stamp = { "STAMP" },
        )
        runBlocking { controller.startRecording({ silentScene }) { true } }
        val readsBeforeLayer = reads

        rule.setContent { MeeshyTheme { CallMontageCaptureLayer(controller, emptyMap(), reduceMotion = true) } }
        rule.waitForIdle()

        assertThat(controller.state.value.recordingStartedAtMillis).isNotNull()
        assertThat(reads).isGreaterThan(readsBeforeLayer)
    }

    @Test
    fun `the montage capture never reads the wall clock and wires the controller duration`() {
        val code = montageCaptureCode()
        val stop = code.substringAfter("internal fun CallCaptureRecordingStop(").substringBefore("\n}\n")

        assertThat(code).doesNotContain("currentTimeMillis")
        assertThat(code).contains("elapsedMillis = { controller.recordingElapsedMillis() ?: 0L }")
        assertThat(stop).contains("rememberRecordingElapsed(startedAtMillis, elapsedMillis)")
        assertThat(code.substringAfter("internal fun rememberRecordingElapsed(")).contains("rememberUpdatedState(elapsedMillis)")
    }

    private val silentScene = CallCaptureScene(CallCaptureLook.Classic(CallMontageStyle.SCREEN), emptyList())

    private object SilentFrames : CallCaptureFrameSource {
        override fun attach(id: String, track: VideoTrack?) = Unit
        override fun detachAll() = Unit
        override suspend fun snapshot(subjects: List<CallCaptureSubject>, maxDimension: Int?): Map<String, Bitmap> = emptyMap()
    }

    private object RefusingSaver : CallCaptureSaving {
        override suspend fun saveImage(image: Bitmap, name: String): Boolean = false
        override suspend fun saveVideo(file: File, name: String): Boolean = false
    }

    private object OpenRecorder : CallCaptureRecording {
        override suspend fun start(width: Int, height: Int): Boolean = true
        override suspend fun append(frame: Bitmap) = Unit
        override suspend fun finish(): File? = null
        override suspend fun cancel() = Unit
    }
}
