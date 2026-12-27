package me.meeshy.ui.component.bubble

import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiAttachmentTranslation
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.translation.TranslationAction
import me.meeshy.sdk.translation.TranslationAction.State
import me.meeshy.ui.component.audio.HeardVoice
import me.meeshy.ui.component.audio.VOICE_ORIGIN_TAG
import me.meeshy.ui.component.audio.VoiceOriginCaption
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Un vocal traduit s'écoute, et la voix qu'on entend se nomme (#26429, loi 7). Jumeau de `VoiceOriginCaptionTests` (iOS). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class VoiceOriginTest {

    @get:Rule
    val compose = createComposeRule()

    private fun heard(playing: Boolean = true, translated: Boolean = true, language: String? = "fr", cloned: Boolean = false, author: String? = "Lucía Ortega") =
        HeardVoice.of(playing, translated, language, cloned, author)

    @Test
    fun `rien ne se dit de la voix de l'auteur, ni quand rien ne joue`() {
        assertThat(heard(playing = false)).isNull()
        assertThat(heard(translated = false)).isNull()
        assertThat(heard(language = null)).isNull()
    }

    @Test
    fun `une voix de synthese ne porte jamais le nom de l'auteur`() {
        assertThat(heard()).isEqualTo(HeardVoice("fr", isCloned = false, author = null))
        assertThat(heard(cloned = true)).isEqualTo(HeardVoice("fr", isCloned = true, author = "Lucía"))
        assertThat(heard(cloned = true, author = " ")).isEqualTo(HeardVoice("fr", isCloned = true, author = null))
    }

    @Test
    fun `la ligne nomme la voix tant qu'elle joue`() {
        val voice = mutableStateOf(heard(cloned = true))
        compose.setContent { MeeshyTheme { VoiceOriginCaption(voice.value, Color.Black) } }
        compose.onNodeWithTag(VOICE_ORIGIN_TAG).assertTextEquals("Cloned voice of Lucía, in French")
        compose.runOnIdle { voice.value = heard() }
        compose.onNodeWithTag(VOICE_ORIGIN_TAG).assertTextEquals("Synthetic voice, in French")
        compose.runOnIdle { voice.value = heard(playing = false) }
        compose.onNodeWithTag(VOICE_ORIGIN_TAG).assertDoesNotExist()
    }

    private fun message(content: String = "", mimeType: String = "audio/mp4", voices: Map<String, String?> = emptyMap()) = ApiMessage(
        id = "m1", conversationId = "c1", senderId = "p1", content = content, originalLanguage = "es",
        attachments = listOf(ApiMessageAttachment(id = "a1", mimeType = mimeType, fileUrl = "https://cdn.test/a1.m4a", translations = voices.mapValues { ApiAttachmentTranslation(url = it.value) })),
    )

    private fun see(state: State) = TranslationAction.Translate("fr", state)
    private val french = mapOf("fr" to "https://cdn.test/fr.m4a")

    @Test
    fun `un vocal s'ecoute quand la voix existe, ou quand on la demande`() {
        assertThat(message(voices = french).listensTo(see(State.READY), "es")).isTrue()
        assertThat(message().listensTo(see(State.REQUEST), "es")).isTrue()
        assertThat(message(voices = french).listensTo(TranslationAction.ShowOriginal, "fr")).isTrue()
    }

    @Test
    fun `une transcription sans voix, un vocal avec un texte et une photo se lisent`() {
        assertThat(message().listensTo(see(State.READY), "es")).isFalse()
        assertThat(message(voices = mapOf("fr" to "")).listensTo(see(State.READY), "es")).isFalse()
        assertThat(message(voices = mapOf("en" to "https://cdn.test/en.m4a")).listensTo(TranslationAction.ShowOriginal, "fr")).isFalse()
        assertThat(message(content = "Escucha", voices = french).listensTo(see(State.READY), "es")).isFalse()
        assertThat(message(mimeType = "image/jpeg").listensTo(see(State.REQUEST), "es")).isFalse()
    }
}
