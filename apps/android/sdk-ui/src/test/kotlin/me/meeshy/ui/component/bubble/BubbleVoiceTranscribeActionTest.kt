package me.meeshy.ui.component.bubble

import android.content.Context
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.onNodeWithTag
import me.meeshy.ui.component.audio.AUDIO_PROGRESS_RING_LABEL_TAG
import androidx.compose.ui.test.performClick
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.AudioPlayerChrome
import me.meeshy.sdk.model.MessageTranscriptionSegment
import me.meeshy.sdk.model.media.AudioPresentation
import me.meeshy.ui.R
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * #21749 — sous le lecteur vocal, « Transcrire » se pose en bas à DROITE, en gras, sans icône devant ;
 * une transcription existante n'offre plus « Retranscrire » et la note talkie ne porte aucune transcription (directive
 * porteur du 2026-12-05, #21856) ; et la bande enrichie n'a plus de « Voir plus » : le plein écran
 * s'ouvre déjà par la pastille de pourcentage.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BubbleVoiceTranscribeActionTest {

    @get:Rule val compose = createComposeRule()
    private val context = ApplicationProvider.getApplicationContext<Context>()

    private val transcribed = voiceNote("t").copy(
        transcriptionText = "bonjour tout le monde",
        transcriptionSegments = listOf(
            MessageTranscriptionSegment(text = "bonjour", startTime = 0.0, endTime = 1.0),
            MessageTranscriptionSegment(text = "tout le monde", startTime = 1.0, endTime = 2.0),
        ),
    )

    private fun show(
        audio: BubbleAudio,
        chrome: AudioPlayerChrome = AudioPlayerChrome.Card,
        fullscreen: Boolean = false,
        playback: BubbleAudioPlayback? = null,
    ) {
        compose.setContent {
            MeeshyTheme {
                BubbleVoicePlayer(
                    audio = audio,
                    playback = playback,
                    onColor = Color.Black,
                    accent = Color(0xFF6366F1),
                    chrome = chrome,
                    callbacks = BubbleCallbacks(
                        onRequestTranscription = { _: BubbleAudio -> },
                        onAudioFullscreen = if (fullscreen) ({ _: BubbleAudio -> }) else null,
                    ),
                )
            }
        }
        compose.waitForIdle()
    }

    private fun button(label: String): SemanticsNodeInteraction = compose.onNode(hasText(label) and hasClickAction())

    private fun SemanticsNodeInteraction.fontWeight(): FontWeight? {
        val layouts = mutableListOf<TextLayoutResult>()
        fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action?.invoke(layouts)
        return layouts.single().layoutInput.style.fontWeight
    }

    private fun assertBottomRightBoldWithoutIcon(label: String) {
        val root = compose.onRoot().getBoundsInRoot()
        val bounds = button(label).getBoundsInRoot()
        val text = compose.onNodeWithText(label, useUnmergedTree = true)
        assertThat(bounds.left).isGreaterThan((root.left + root.right) / 2)
        assertThat(bounds.right).isGreaterThan(root.right - 24.dp)
        assertThat(text.fontWeight()).isEqualTo(FontWeight.Bold)
        assertThat((bounds.right - bounds.left) - (text.getBoundsInRoot().right - text.getBoundsInRoot().left)).isLessThan(12.dp)
    }

    @Test
    fun `Transcrire se pose en bas a droite en gras sans icone`() {
        show(voiceNote("a"))

        assertBottomRightBoldWithoutIcon(context.getString(R.string.media_audio_transcribe))
    }

    @Test
    fun `#21928 Transcrire suit le disque d'aussi pres qu'iOS, sans bande vide entre les deux`() {
        show(voiceNote("g"), chrome = AudioPlayerChrome.FlatFocused)

        val disc = compose.onNodeWithContentDescription(context.getString(R.string.media_audio_play), useUnmergedTree = true).getBoundsInRoot()
        val cta = compose.onNodeWithText(context.getString(R.string.media_audio_transcribe), useUnmergedTree = true).getBoundsInRoot()
        // iOS : réserve sous le disque 9,5 pt, marge de rangée 8 pt, puis le bouton et sa marge de 6 pt.
        assertThat(cta.top - disc.bottom).isAtMost(24.dp)
    }

    private fun assertNoTranscribeActionUnder(chrome: AudioPlayerChrome) {
        show(transcribed, chrome)

        compose.onNodeWithText(context.getString(R.string.media_audio_retranscribe), useUnmergedTree = true).assertDoesNotExist()
        compose.onNodeWithText(context.getString(R.string.media_audio_transcribe), useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `une transcription existante n'offre plus Retranscrire en mode bulle`() = assertNoTranscribeActionUnder(AudioPlayerChrome.Card)

    @Test
    fun `une transcription existante n'offre plus Retranscrire sur la ligne focale du mode script`() =
        assertNoTranscribeActionUnder(AudioPlayerChrome.FlatFocused)

    @Test
    fun `une transcription existante n'offre plus Retranscrire sur une ligne ordinaire du mode script`() =
        assertNoTranscribeActionUnder(AudioPlayerChrome.FlatMinimal)

    @Test
    fun `le pourcentage sous l anneau ne creuse pas de vide avant la transcription`() {
        show(transcribed, playback = BubbleAudioPlayback(attachmentId = transcribed.attachmentId, isPlaying = false, isLoading = false, progress = 0.5f, timeLabel = "0:01 / 0:02", currentSeconds = 1.0))

        val percent = compose.onNodeWithTag(AUDIO_PROGRESS_RING_LABEL_TAG, useUnmergedTree = true).getBoundsInRoot()
        val transcript = compose.onNodeWithText("bonjour", substring = true, useUnmergedTree = true).getBoundsInRoot()
        assertThat(transcript.top - percent.bottom).isAtMost(6.dp)
    }

    @Test
    fun `la note talkie ne montre ni transcription ni Transcrire`() {
        show(transcribed.copy(presentation = AudioPresentation.TALKIE))

        compose.onNodeWithText("tout le monde", substring = true, useUnmergedTree = true).assertDoesNotExist()
        compose.onNodeWithText(context.getString(R.string.media_audio_retranscribe), useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `la note talkie sans transcription n'offre pas Transcrire`() {
        show(voiceNote("k").copy(presentation = AudioPresentation.TALKIE))

        compose.onNodeWithText(context.getString(R.string.media_audio_transcribe), useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `la bande enrichie n'a plus de Voir plus sous une longue transcription`() {
        val words = (1..60).map { "mot$it" }
        val long = voiceNote("l").copy(
            transcriptionText = words.joinToString(" "),
            transcriptionSegments = words.mapIndexed { i, w -> MessageTranscriptionSegment(text = w, startTime = i.toDouble(), endTime = i + 1.0) },
        )
        show(long, chrome = AudioPlayerChrome.FlatFocused, fullscreen = true)

        compose.onNodeWithText(context.getString(R.string.media_audio_transcription_see_more), useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `la carte deplie une longue transcription par un chevron seul, sans Voir plus ecrit`() {
        val words = (1..80).map { "parole$it" }
        val long = voiceNote("c").copy(
            transcriptionText = words.joinToString(" "),
            transcriptionSegments = words.mapIndexed { i, w -> MessageTranscriptionSegment(text = w, startTime = i.toDouble(), endTime = i + 1.0) },
        )
        show(long, chrome = AudioPlayerChrome.Card)

        compose.onNodeWithText(context.getString(R.string.media_audio_transcription_see_more), useUnmergedTree = true).assertDoesNotExist()
        compose.onNodeWithContentDescription(context.getString(R.string.audio_transcription_expand_a11y)).assertHasClickAction().performClick()
        compose.onNodeWithText(context.getString(R.string.media_audio_transcription_see_less), useUnmergedTree = true).assertDoesNotExist()
        compose.onNodeWithContentDescription(context.getString(R.string.audio_transcription_collapse_a11y)).assertExists()
    }
}
