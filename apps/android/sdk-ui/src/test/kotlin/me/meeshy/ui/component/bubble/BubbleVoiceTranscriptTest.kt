package me.meeshy.ui.component.bubble

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.AudioPlayerChrome
import me.meeshy.sdk.model.MessageTranscriptionSegment
import me.meeshy.sdk.model.media.AudioPresentation
import me.meeshy.ui.R
import me.meeshy.ui.component.kit.MeeshyTranslationSheetMetrics
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * #26780 — sous un vocal, un drapeau par langue qu'on peut entendre, et à l'angle bas droit le dépliant d'une
 * transcription longue. Les drapeaux restent quand le texte est replié ou masqué ; l'état déplié est celui du vocal.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BubbleVoiceTranscriptTest {

    @get:Rule val compose = createComposeRule()
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val locale = context.resources.configuration.locales[0]

    private val chosen = mutableListOf<String?>()
    private val sought = mutableListOf<Double>()

    private fun spoken(word: String, count: Int) =
        List(count) { MessageTranscriptionSegment(text = "$word$it", startTime = it.toDouble(), endTime = it + 1.0) }

    private fun voice(word: String = "mot", count: Int = 80, id: String = "a", translated: List<String> = listOf("en", "de")) = voiceNote(id).copy(
        transcriptionText = spoken(word, count).joinToString(" ") { it.text },
        transcriptionSegments = spoken(word, count),
        originalLanguage = "fr",
        translatedLanguages = translated,
    )

    private var audio by mutableStateOf(voice())

    private fun show(
        voice: BubbleAudio,
        chrome: AudioPlayerChrome = AudioPlayerChrome.Card,
        autoReveal: Boolean = true,
        offersLanguages: Boolean = true,
        playback: BubbleAudioPlayback? = null,
    ) {
        audio = voice
        compose.setContent {
            MeeshyTheme {
                BubbleVoicePlayer(
                    audio = audio,
                    playback = playback,
                    onColor = Color.Black,
                    accent = Color(0xFF6366F1),
                    chrome = chrome,
                    autoRevealTranscription = autoReveal,
                    callbacks = BubbleCallbacks(
                        onAudioSeek = { _: BubbleAudio, seconds: Double -> sought += seconds },
                        onShowLanguage = { language: String? -> chosen += language; Unit }.takeIf { offersLanguages },
                    ),
                )
            }
        }
        compose.waitForIdle()
    }

    private fun flag(code: String): SemanticsNodeInteraction = compose.onNodeWithContentDescription(
        context.getString(R.string.kit_translation_mark_listen_in, MeeshyTranslationSheetMetrics.spokenLanguage(code, locale)),
    )

    private val unfold get() = compose.onNodeWithContentDescription(context.getString(R.string.audio_transcription_expand_a11y))
    private val fold get() = compose.onNodeWithContentDescription(context.getString(R.string.audio_transcription_collapse_a11y))
    private val transcribe get() = compose.onNodeWithText(context.getString(R.string.media_audio_transcribe))
    private fun text(part: String) = compose.onNodeWithText(part, substring = true, useUnmergedTree = true)

    @Test
    fun `chaque langue du vocal a son drapeau et le toucher la choisit`() {
        show(voice(count = 3))

        listOf("fr", "en", "de").forEach { flag(it).assertExists() }
        flag("en").performClick()

        assertThat(chosen).containsExactly("en")
    }

    @Test
    fun `le drapeau de la langue d'origine rend l'original par son code`() {
        show(voice(count = 3).copy(isAudioTranslated = true, audioLanguage = "en"))

        flag("en").assertIsSelected()
        flag("fr").assertIsNotSelected()
        flag("fr").performClick()

        assertThat(chosen).containsExactly("fr")
    }

    @Test
    fun `le drapeau de la langue entendue est selectionne et son toucher ne fait rien`() {
        show(voice(count = 3))

        flag("fr").assertIsSelected()
        flag("fr").performClick()

        assertThat(chosen).isEmpty()
    }

    @Test
    fun `une seule langue ne montre aucun drapeau`() {
        show(voice(count = 3, translated = emptyList()))

        flag("fr").assertDoesNotExist()
    }

    @Test
    fun `sans hote qui change de langue aucun drapeau n'apparait`() {
        show(voice(count = 3), offersLanguages = false)

        flag("en").assertDoesNotExist()
    }

    @Test
    fun `un vocal protege n'offre aucune langue`() {
        show(voice(count = 3).copy(isProtected = true))

        flag("en").assertDoesNotExist()
    }

    @Test
    fun `une note talkie n'offre aucune langue`() {
        show(voice(count = 3).copy(presentation = AudioPresentation.TALKIE))

        flag("en").assertDoesNotExist()
    }

    @Test
    fun `les drapeaux restent quand le texte attend derriere Transcrire`() {
        show(voice(), autoReveal = false)

        flag("en").assertExists()
        unfold.assertDoesNotExist()

        transcribe.performClick()

        text("mot0").assertExists()
        flag("en").assertExists()
        unfold.assertExists()
    }

    @Test
    fun `les drapeaux restent quand aucun texte n'est servi`() {
        show(voice().copy(transcriptionText = null, transcriptionSegments = emptyList()))

        flag("en").assertExists()
        unfold.assertDoesNotExist()
    }

    private fun assertFoldsInPlace(chrome: AudioPlayerChrome) {
        show(voice(), chrome)

        text("…").assertExists()
        text("mot79").assertDoesNotExist()
        unfold.performClick()
        text("mot79").assertExists()
        text("…").assertDoesNotExist()
        fold.performClick()
        text("mot79").assertDoesNotExist()
    }

    @Test
    fun `une transcription longue se deplie et se replie sur place en carte`() = assertFoldsInPlace(AudioPlayerChrome.Card)

    @Test
    fun `une transcription longue se deplie et se replie sur place en rangee plate`() = assertFoldsInPlace(AudioPlayerChrome.FlatFocused)

    @Test
    fun `une transcription courte n'a pas de bouton`() {
        show(voice(count = 20))

        text("mot19").assertExists()
        unfold.assertDoesNotExist()
    }

    @Test
    fun `la citation de la bande minimale n'a rien a deplier`() {
        show(voice(), AudioPlayerChrome.FlatMinimal)

        unfold.assertDoesNotExist()
    }

    @Test
    fun `le depliant est a l'angle bas droit, sur la ligne des drapeaux, et se touche sur 48 dp`() {
        show(voice())

        val root = compose.onRoot().getBoundsInRoot()
        val button = unfold.getBoundsInRoot()
        assertThat((root.right - button.right).value).isLessThan(24f)
        assertThat(button.top.value).isAtLeast(text("mot0").getBoundsInRoot().bottom.value)
        assertThat((button.bottom - flag("en").getBoundsInRoot().bottom).value).isWithin(0.5f).of(0f)
        assertThat(button.bottom - button.top).isLessThan(48.dp)
        listOf(unfold, flag("en")).forEach {
            val touch = it.fetchSemanticsNode().touchBoundsInRoot
            with(compose.density) {
                assertThat(touch.width.toDp().value).isAtLeast(47.5f)
                assertThat(touch.height.toDp().value).isAtLeast(47.5f)
            }
        }
    }

    @Test
    fun `changer de langue garde le texte deplie`() {
        show(voice())
        unfold.performClick()

        audio = voice(word = "word").copy(isAudioTranslated = true, audioLanguage = "en", isTranscriptionTranslated = true)

        text("word79").assertExists()
        fold.assertExists()
        flag("en").assertIsSelected()
    }

    @Test
    fun `le vocal suivant a la meme place commence replie`() {
        show(voice())
        unfold.performClick()

        audio = voice(id = "b")

        text("mot79").assertDoesNotExist()
        unfold.assertExists()
    }

    @Test
    fun `un mot du texte deplie place la lecture`() {
        val playback = BubbleAudioPlayback(attachmentId = "a", isPlaying = true, isLoading = false, progress = 0.1f, timeLabel = "0:03 / 0:30", currentSeconds = 3.0)
        show(voice(count = 50), AudioPlayerChrome.FlatFocused, playback = playback)

        text("mot5").performClick()
        unfold.performClick()
        text("mot49").performClick()

        assertThat(sought).containsExactly(5.0, 49.0).inOrder()
    }
}
