package me.meeshy.app.calls

import android.content.Context
import android.graphics.Bitmap
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.StandardTestDispatcher
import me.meeshy.feature.calls.R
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
 * #20928 — et le lecteur d'écran entend cette durée.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CallCaptureRecordingChronoTest {
    @get:Rule val rule = createComposeRule()

    private val context: Context = ApplicationProvider.getApplicationContext()

    private fun spoken(clock: String): String = context.getString(R.string.call_mode_recording_elapsed, clock)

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

    @Test
    fun `while filming, the screen reader hears the duration the controller measures`() {
        var now = 50_000L
        val controller = recordingController(clock = { now })
        runBlocking { controller.startRecording({ silentScene }) { true } }
        now = 51_000L

        rule.setContent { MeeshyTheme { CallMontageCaptureLayer(controller, emptyMap(), reduceMotion = true) } }

        rule.onNodeWithContentDescription(spoken("0:01"), useUnmergedTree = true).assertExists()
    }

    @Test
    fun `the chrono ticks on the next whole second, not one second after its last reading`() {
        val origin = rule.mainClock.currentTime
        rule.setContent {
            MeeshyTheme {
                CallCaptureRecordingStop(
                    startedAtMillis = 1L,
                    elapsedMillis = { 5_400L + rule.mainClock.currentTime - origin },
                    onStop = {},
                )
            }
        }
        rule.onNodeWithContentDescription(spoken("0:05"), useUnmergedTree = true).assertExists()

        rule.mainClock.advanceTimeBy(600)

        rule.onNodeWithContentDescription(spoken("0:06"), useUnmergedTree = true).assertExists()
    }

    @Test
    fun `the chrono does not tick before the next whole second`() {
        var now = 5_400L
        rule.setContent {
            MeeshyTheme {
                CallCaptureRecordingStop(startedAtMillis = 1L, elapsedMillis = { now }, onStop = {})
            }
        }
        rule.onNodeWithContentDescription(spoken("0:05"), useUnmergedTree = true).assertExists()
        now = 6_100L

        rule.mainClock.advanceTimeBy(450)

        rule.onNodeWithContentDescription(spoken("0:05"), useUnmergedTree = true).assertExists()

        rule.mainClock.advanceTimeBy(200)

        rule.onNodeWithContentDescription(spoken("0:06"), useUnmergedTree = true).assertExists()
    }

    @Test
    fun `a new elapsed source is first read at the next tick, the loop never restarts`() {
        var swappedReads = 0
        var source by mutableStateOf<() -> Long>({ 5_000L })
        rule.setContent {
            MeeshyTheme {
                val elapsed by rememberRecordingElapsed(startedAtMillis = 1L, elapsedMillis = source)
                Text(CallModeGestureRule.clock(elapsed))
            }
        }
        rule.onNodeWithText("0:05").assertExists()

        source = { swappedReads += 1; 70_000L }
        rule.waitForIdle()

        assertThat(swappedReads).isEqualTo(0)
        rule.onNodeWithText("0:05").assertExists()

        rule.mainClock.advanceTimeBy(1_100)

        assertThat(swappedReads).isEqualTo(1)
        rule.onNodeWithText("1:10").assertExists()
    }

    private fun recordingController(clock: () -> Long) = CallCaptureController(
        frames = SilentFrames,
        painter = { _, _, _, _ -> null },
        saver = RefusingSaver,
        recorders = { OpenRecorder },
        scope = CoroutineScope(StandardTestDispatcher()),
        clock = clock,
        stamp = { "STAMP" },
    )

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
