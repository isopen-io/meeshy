package me.meeshy.ui.component.audio

import me.meeshy.ui.R
import androidx.test.core.app.ApplicationProvider
import android.content.Context
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.playback.AudioPlaybackState
import me.meeshy.sdk.translation.TranslationAction
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Les langues du vocal au pied du plein écran (iOS `inlineLanguageFlags`) : le même geste que dans le fil, l'appui long
 * pour la feuille, et ce que choisir une langue fait — changer la piste jouée sans perdre ni la page ni la file.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AudioFullscreenLanguagesTest {

    @get:Rule
    val compose = createComposeRule()

    private fun voice(
        translated: List<String> = listOf("en", "es"),
        playing: String? = null,
    ) = audioSource("a", 1_000L).copy(
        originalLanguage = "fr",
        translatedLanguages = translated,
        trackLanguage = playing ?: "fr",
        isTranslatedTrack = playing != null,
    )

    private fun showStrip(source: AudioFullscreenSource, port: AudioFullscreenTranscriptPort?, interactions: MutableList<Unit> = mutableListOf()) {
        compose.setContent {
            MeeshyTheme {
                AudioFullscreenLanguages(source, port, Color.Magenta, onInteraction = { interactions += Unit })
            }
        }
    }

    @Test
    fun `le geste du fil est au pied du plein ecran, avec la langue proposee`() {
        showStrip(voice(), FakeTranscriptPort())

        compose.onNodeWithTag(AUDIO_FULLSCREEN_TRANSLATE_TAG).assertExists()
        compose.onNodeWithText("See in English", useUnmergedTree = true).assertExists()
    }

    @Test
    fun `voir une langue passe par l hote et relance l effacement du chrome`() {
        val port = FakeTranscriptPort()
        val interactions = mutableListOf<Unit>()
        showStrip(voice(), port, interactions)

        compose.onNodeWithTag(AUDIO_FULLSCREEN_TRANSLATE_TAG).performClick()

        assertThat(port.shown).containsExactly("a" to "en")
        assertThat(interactions).hasSize(1)
    }

    @Test
    fun `sur une piste traduite le geste rend la voix d origine`() {
        val port = FakeTranscriptPort(translation = TranslationAction.ShowOriginal)
        showStrip(voice(playing = "en"), port)

        compose.onNodeWithTag(AUDIO_FULLSCREEN_TRANSLATE_TAG).performClick()

        assertThat(port.shown).containsExactly("a" to null)
    }

    @Test
    fun `l appui long ouvre la feuille des langues`() {
        val port = FakeTranscriptPort()
        showStrip(voice(), port)

        compose.onNodeWithTag(AUDIO_FULLSCREEN_TRANSLATE_TAG).performSemanticsAction(SemanticsActions.OnLongClick)

        assertThat(port.opened).containsExactly("a")
        assertThat(port.shown).isEmpty()
    }

    @Test
    fun `sans rien a traduire, ou sans hote, il n y a pas de geste`() {
        val port = mutableStateOf<AudioFullscreenTranscriptPort?>(FakeTranscriptPort(translation = TranslationAction.None))
        compose.setContent { MeeshyTheme { AudioFullscreenLanguages(voice(), port.value, Color.Magenta, onInteraction = {}) } }
        compose.onNodeWithTag(AUDIO_FULLSCREEN_TRANSLATE_TAG).assertDoesNotExist()

        compose.runOnIdle { port.value = null }
        compose.onNodeWithTag(AUDIO_FULLSCREEN_TRANSLATE_TAG).assertDoesNotExist()
    }

    private fun showPage(source: MutableState<AudioFullscreenSource>, player: FakeAudioFullscreenPlayer, port: AudioFullscreenTranscriptPort?) {
        compose.setContent {
            MeeshyTheme {
                AudioFullscreenPage(
                    source = source.value,
                    pageIndex = 0,
                    pageCount = 1,
                    player = player,
                    heardPositionMs = null,
                    upcoming = { emptyList() },
                    accent = Color.Magenta,
                    chromeVisible = true,
                    onClose = {},
                    onToggleChrome = {},
                    onRevealChrome = {},
                    onChromeInteraction = {},
                    onDownload = null,
                    onNext = null,
                    onPrevious = null,
                    transcripts = port,
                )
            }
        }
    }

    @Test
    fun `une langue choisie pendant l ecoute recharge la piste de la page sans relancer ni remplacer la file`() {
        val player = FakeAudioFullscreenPlayer()
        player.mutablePlayback.value = AudioPlaybackState(attachmentId = "a", isPlaying = true, durationMs = 4_000L)
        val source = mutableStateOf(voice())
        compose.mainClock.autoAdvance = false
        showPage(source, player, FakeTranscriptPort())
        elapse(100)

        compose.runOnIdle { source.value = source.value.copy(url = "https://cdn.meeshy.me/a-en.m4a", trackLanguage = "en", isTranslatedTrack = true) }
        elapse(100)

        assertThat(player.switched.last()).isEqualTo("https://cdn.meeshy.me/a-en.m4a")
        assertThat(player.starts).isEmpty()
        assertThat(player.replaced).isEmpty()
    }

    @Test
    fun `une langue choisie a l arret ne relance pas la lecture`() {
        val player = FakeAudioFullscreenPlayer()
        player.mutablePlayback.value = AudioPlaybackState(attachmentId = "a", isPlaying = false, durationMs = 4_000L)
        val source = mutableStateOf(voice())
        showPage(source, player, FakeTranscriptPort())
        compose.waitForIdle()

        compose.runOnIdle { source.value = source.value.copy(url = "https://cdn.meeshy.me/a-en.m4a", trackLanguage = "en", isTranslatedTrack = true) }
        compose.waitForIdle()

        assertThat(player.switched).isEmpty()
        assertThat(player.toggles).isEqualTo(0)
    }

    @Test
    fun `apres une langue choisie a l arret, lire joue la nouvelle piste et non l ancienne`() {
        val player = FakeAudioFullscreenPlayer().apply { switchReloads = true }
        player.mutablePlayback.value = AudioPlaybackState(attachmentId = "a", isPlaying = false, durationMs = 4_000L)
        val source = mutableStateOf(voice().copy(url = "https://cdn.meeshy.me/a-en.m4a", trackLanguage = "en", isTranslatedTrack = true))
        showPage(source, player, FakeTranscriptPort())
        compose.waitForIdle()

        compose.onNodeWithContentDescription(playLabel()).performClick()
        compose.waitForIdle()

        assertThat(player.switched).containsExactly("https://cdn.meeshy.me/a-en.m4a")
        assertThat(player.toggles).isEqualTo(0)
    }

    @Test
    fun `a l arret sur la piste deja servie, lire reprend la lecture`() {
        val player = FakeAudioFullscreenPlayer()
        player.mutablePlayback.value = AudioPlaybackState(attachmentId = "a", isPlaying = false, durationMs = 4_000L)
        compose.mainClock.autoAdvance = false
        showPage(mutableStateOf(voice()), player, FakeTranscriptPort())
        elapse(100)

        compose.onNodeWithContentDescription(playLabel()).performClick()
        elapse(100)

        assertThat(player.toggles).isEqualTo(1)
    }

    @Test
    fun `une langue touchee a l arret joue la piste choisie, comme iOS`() {
        val player = FakeAudioFullscreenPlayer().apply { switchReloads = true }
        player.mutablePlayback.value = AudioPlaybackState(attachmentId = "a", isPlaying = false, durationMs = 4_000L)
        val source = mutableStateOf(voice())
        val port = FakeTranscriptPort()
        showPage(source, player, port)
        compose.waitForIdle()

        compose.onNodeWithTag(AUDIO_FULLSCREEN_TRANSLATE_TAG).performSemanticsAction(SemanticsActions.OnClick)
        compose.runOnIdle { source.value = source.value.copy(url = "https://cdn.meeshy.me/a-en.m4a", trackLanguage = "en", isTranslatedTrack = true) }
        compose.waitForIdle()

        assertThat(port.shown).containsExactly("a" to "en")
        assertThat(player.switched).containsExactly("https://cdn.meeshy.me/a-en.m4a")
    }

    @Test
    fun `une version demandee ne part pas toute seule a son arrivee`() {
        val player = FakeAudioFullscreenPlayer().apply { switchReloads = true }
        player.mutablePlayback.value = AudioPlaybackState(attachmentId = "a", isPlaying = false, durationMs = 4_000L)
        val source = mutableStateOf(voice(translated = emptyList()))
        val port = FakeTranscriptPort(translation = TranslationAction.Translate("en", TranslationAction.State.REQUEST))
        showPage(source, player, port)
        compose.waitForIdle()

        compose.onNodeWithTag(AUDIO_FULLSCREEN_TRANSLATE_TAG).performSemanticsAction(SemanticsActions.OnClick)
        compose.runOnIdle { source.value = source.value.copy(url = "https://cdn.meeshy.me/a-en.m4a", trackLanguage = "en", isTranslatedTrack = true) }
        compose.waitForIdle()

        assertThat(port.shown).containsExactly("a" to "en")
        assertThat(player.switched).isEmpty()
        assertThat(player.toggles).isEqualTo(0)
    }

    private fun elapse(millis: Long) {
        val until = compose.mainClock.currentTime + millis
        while (compose.mainClock.currentTime < until) compose.mainClock.advanceTimeByFrame()
    }

    private fun playLabel(): String =
        ApplicationProvider.getApplicationContext<Context>().getString(R.string.media_playAudio)

    @Test
    fun `la page porte le geste et l etat vide de la transcription`() {
        val source = mutableStateOf(voice())
        showPage(source, FakeAudioFullscreenPlayer(), FakeTranscriptPort())
        compose.waitForIdle()

        compose.onNodeWithTag(AUDIO_FULLSCREEN_TRANSLATE_TAG, useUnmergedTree = true).assertExists()
        compose.onNodeWithTag(AUDIO_FULLSCREEN_TRANSCRIPT_EMPTY_TAG, useUnmergedTree = true).assertExists()
    }
}
