package me.meeshy.ui.component.video

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.compose.runtime.CompositionLocalProvider
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.core.kernel.keep.KernelKeepSource
import me.meeshy.core.kernel.keep.KernelKeeping
import me.meeshy.ui.component.kernel.LocalKernelKeep
import me.meeshy.ui.component.audio.AUDIO_PROGRESS_RING_LABEL_TAG
import me.meeshy.sdk.model.fullscreen.AudioFullscreenOffer
import me.meeshy.ui.component.viewer.ImageViewerActions
import me.meeshy.ui.component.viewer.ImageViewerExit
import me.meeshy.ui.component.viewer.WatchOnlyViewerActions
import me.meeshy.ui.component.viewer.VIEWER_EXIT_NOTICE_TAG
import me.meeshy.ui.component.viewer.ViewerExitNotice
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #13915 — la vidéo plein écran se ferme d'un glissement vers le bas, comme la visionneuse d'images, et porte le menu ⋯
 * des sorties que son hôte lui confie (Enregistrer, Partager).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w360dp-h800dp-xhdpi")
class MeeshyVideoViewerComposeTest {

    @get:Rule
    val compose = createComposeRule()

    private var closed = 0
    private val picked = mutableListOf<ImageViewerExit>()

    private fun show(exits: List<ImageViewerExit> = emptyList()) {
        compose.setContent {
            MeeshyVideoViewer(
                mediaUrl = "file:///sdcard/clip.mp4",
                onDismiss = { closed++ },
                exits = exits,
                onExit = { picked += it },
            )
        }
        compose.waitForIdle()
    }

    @Test
    fun `a swipe down closes the video`() {
        show()

        compose.onNodeWithTag(VIDEO_VIEWER_STAGE_TAG).performTouchInput {
            swipeDown(startY = top + 40f, endY = bottom - 40f, durationMillis = 300)
        }
        compose.waitForIdle()

        assertThat(closed).isEqualTo(1)
    }

    @Test
    fun `a short drag springs back and keeps the video open`() {
        show()

        compose.onNodeWithTag(VIDEO_VIEWER_STAGE_TAG).performTouchInput {
            swipeDown(startY = centerY, endY = centerY + 60f, durationMillis = 300)
        }
        compose.waitForIdle()

        assertThat(closed).isEqualTo(0)
    }

    @Test
    fun `the sound button mutes the video and says so`() {
        show()

        compose.onNodeWithContentDescription("Mute the video").performClick()
        compose.waitForIdle()

        compose.onNodeWithContentDescription("Unmute the video").assertExists()
        compose.onNodeWithContentDescription("Mute the video").assertDoesNotExist()
    }

    @Test
    fun `the more menu offers the exits of its host and hands back the one touched`() {
        show(exits = listOf(ImageViewerExit.Save, ImageViewerExit.Share))

        compose.onNodeWithContentDescription("More").performClick()
        compose.onNodeWithText("Save").assertExists()
        compose.onNodeWithText("Share").performClick()
        compose.waitForIdle()

        assertThat(picked).containsExactly(ImageViewerExit.Share)
    }

    @Test
    fun `without exits the video has no more menu`() {
        show()

        compose.onNodeWithContentDescription("More").assertDoesNotExist()
    }

    @Test
    fun `the centre button pauses then resumes the video`() {
        lateinit var stage: VideoStageState
        compose.setContent {
            stage = rememberVideoStageState()
            VideoViewerStage(
                state = stage,
                mediaUrl = "file:///sdcard/clip.mp4",
                onTapMedia = {},
                onControlsWanted = {},
                onDismiss = {},
            )
        }
        awaitTheAbsentClipFailure(stage)
        compose.runOnIdle {
            stage.failed = false
            stage.paused = false
        }

        compose.onNodeWithContentDescription("Pause").performSemanticsAction(SemanticsActions.OnClick)
        compose.waitForIdle()
        assertThat(stage.paused).isTrue()

        compose.onNodeWithContentDescription("Play").performSemanticsAction(SemanticsActions.OnClick)
        compose.waitForIdle()
        assertThat(stage.paused).isFalse()
    }

    /**
     * #24800 — le clip du témoin n'existe pas : son lecteur échoue sur son propre fil, à une heure que l'inactivité du fil
     * principal n'attend pas. Remis debout avant que l'échec soit arrivé, l'état retombait en pause entre deux touchers.
     */
    private fun awaitTheAbsentClipFailure(stage: VideoStageState) {
        compose.waitUntil(timeoutMillis = ABSENT_CLIP_FAILURE_MILLIS) { stage.failed }
    }

    @Test
    fun `the video has a track to move through it`() {
        show()

        compose.onNodeWithTag(VIDEO_SCRUB_TRACK_TAG).assertExists()
    }

    @Test
    fun `the result of an exit is said in a capsule under the more menu`() {
        compose.setContent {
            MeeshyVideoViewer(
                mediaUrl = "file:///sdcard/clip.mp4",
                onDismiss = {},
                exits = listOf(ImageViewerExit.Save),
                notice = ViewerExitNotice("Saved to gallery"),
            )
        }
        compose.waitForIdle()

        compose.onNodeWithTag(VIEWER_EXIT_NOTICE_TAG).assertExists()
    }

    @Test
    fun `without a result the video shows no capsule`() {
        show()

        compose.onNodeWithTag(VIEWER_EXIT_NOTICE_TAG).assertDoesNotExist()
    }

    @Test
    fun `a video that could not be read offers to try again in place of its centre button and its ring`() {
        lateinit var stage: VideoStageState
        compose.setContent {
            stage = rememberVideoStageState()
            VideoViewerStage(
                state = stage,
                mediaUrl = "file:///sdcard/clip.mp4",
                onTapMedia = {},
                onControlsWanted = {},
                onDismiss = {},
            )
        }
        compose.runOnIdle { stage.fail() }

        compose.onNodeWithTag(VIDEO_VIEWER_RETRY_TAG).assertExists()
        compose.onNodeWithContentDescription("Pause").assertDoesNotExist()
        compose.onNodeWithContentDescription("Play").assertDoesNotExist()
        compose.onNodeWithTag(AUDIO_PROGRESS_RING_LABEL_TAG).assertDoesNotExist()
    }

    private class PieceHost(private val offer: AudioFullscreenOffer) : ImageViewerActions {
        val gestures = mutableListOf<String>()
        override fun offer(page: Int) = offer
        override fun quickReactions() = listOf("❤️", "👍")
        override fun ownReactions(page: Int) = emptySet<String>()
        override fun react(page: Int, emoji: String) { gestures += "react:$page:$emoji" }
        override fun reply(page: Int) { gestures += "reply:$page" }
        override fun forward(page: Int) { gestures += "forward:$page" }
        override fun imager(page: Int) { gestures += "imager:$page" }
    }

    private fun showWith(host: ImageViewerActions?) {
        compose.setContent {
            MeeshyVideoViewer(mediaUrl = "file:///sdcard/clip.mp4", onDismiss = { closed++ }, actions = host)
        }
        compose.waitForIdle()
    }

    @Test
    fun `#22125 the video carries the column of the photo, react, reply and forward`() {
        showWith(PieceHost(AudioFullscreenOffer(react = true, reply = true, forward = true, compose = false)))

        compose.onNodeWithContentDescription("React").assertExists()
        compose.onNodeWithContentDescription("Reply").assertExists()
        compose.onNodeWithContentDescription("Forward").assertExists()
    }

    @Test
    fun `#22125 reply cites the piece and closes the video, forward keeps it open`() {
        val host = PieceHost(AudioFullscreenOffer(react = true, reply = true, forward = true, compose = false))
        showWith(host)

        compose.onNodeWithContentDescription("Forward").performClick()
        compose.waitForIdle()
        assertThat(closed).isEqualTo(0)
        compose.onNodeWithContentDescription("Reply").performClick()
        compose.waitForIdle()

        assertThat(host.gestures).containsExactly("forward:0", "reply:0").inOrder()
        assertThat(closed).isEqualTo(1)
    }

    @Test
    fun `#22125 react opens the emoji row and the choice reacts to the piece`() {
        val host = PieceHost(AudioFullscreenOffer(react = true, reply = false, forward = false, compose = false))
        showWith(host)

        compose.onNodeWithContentDescription("React").performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription("React with 👍").performClick()
        compose.waitForIdle()

        assertThat(host.gestures).containsExactly("react:0:👍")
    }

    @Test
    fun `#22125 a protected video offers no column`() {
        showWith(PieceHost(AudioFullscreenOffer.None))

        compose.onNodeWithContentDescription("React").assertDoesNotExist()
        compose.onNodeWithContentDescription("Reply").assertDoesNotExist()
    }

    private class RecordingKeep(available: Boolean) : KernelKeeping {
        override val isAvailable: StateFlow<Boolean> = MutableStateFlow(available).asStateFlow()
        override val isPreparing: StateFlow<Boolean> = MutableStateFlow(false).asStateFlow()
        val kept = mutableListOf<KernelKeepRequest>()
        override fun keep(requests: List<KernelKeepRequest>) { kept += requests }
    }

    private val clip = KernelKeepRequest("https://cdn.meeshy.me/clip.mp4", KernelKeepSource.CONVERSATION, mimeType = "video/mp4")

    private fun showKeeping(
        keep: KernelKeeping,
        request: KernelKeepRequest? = clip,
        secure: Boolean = false,
        exits: List<ImageViewerExit> = emptyList(),
    ) {
        compose.setContent {
            CompositionLocalProvider(LocalKernelKeep provides keep) {
                MeeshyVideoViewer(
                    mediaUrl = "file:///sdcard/clip.mp4",
                    onDismiss = { closed++ },
                    secure = secure,
                    exits = exits,
                    actions = WatchOnlyViewerActions { request },
                )
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `#24445 the more menu keeps the video in the Kernel, then closes it so the sheet shows`() {
        val keep = RecordingKeep(available = true)
        showKeeping(keep)

        compose.onNodeWithContentDescription("More").performClick()
        compose.onNodeWithText("Add to Kernel").performClick()
        compose.waitForIdle()

        assertThat(keep.kept).containsExactly(clip)
        assertThat(closed).isEqualTo(1)
    }

    private fun assertNoKernelVerb() {
        compose.onNodeWithText("Add to Kernel").assertDoesNotExist()
        compose.onNodeWithContentDescription("More").assertDoesNotExist()
    }

    @Test
    fun `#24445 without the Kernel the verb does not exist`() {
        showKeeping(RecordingKeep(available = false))

        assertNoKernelVerb()
    }

    @Test
    fun `#24445 a video with no address in clear has nothing to keep`() {
        showKeeping(RecordingKeep(available = true), request = null)

        assertNoKernelVerb()
    }

    @Test
    fun `#24445 a watch-only video (media hub) keeps Save and Share and adds the Kernel after Save, without react or reply`() {
        showKeeping(RecordingKeep(available = true), exits = listOf(ImageViewerExit.Save, ImageViewerExit.Share))

        compose.onNodeWithContentDescription("React").assertDoesNotExist()
        compose.onNodeWithContentDescription("Reply").assertDoesNotExist()
        compose.onNodeWithContentDescription("More").performClick()
        compose.onNodeWithText("Save").assertExists()
        compose.onNodeWithText("Add to Kernel").assertExists()
    }

    @Test
    fun `#24445 a protected video is never offered to the Kernel`() {
        showKeeping(RecordingKeep(available = true), secure = true)

        assertNoKernelVerb()
    }
}

/** À l'heure réelle du fil du lecteur : une machine de CI chargée a dépassé dix secondes. L'attente cesse dès l'échec reçu. */
private const val ABSENT_CLIP_FAILURE_MILLIS = 60_000L
