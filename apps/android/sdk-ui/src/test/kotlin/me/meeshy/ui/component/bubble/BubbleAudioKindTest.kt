package me.meeshy.ui.component.bubble

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.ApiAttachmentTranslation
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.media.AudioPresentation
import me.meeshy.sdk.model.media.MediaAvailabilityState
import me.meeshy.sdk.translation.AutomaticTranslationRule
import org.junit.Rule
import org.junit.Test

class BubbleAudioKindTest {

    @get:Rule
    val automaticTranslation = AutomaticTranslationRule()

    private val prefs = object : LanguageResolver.ContentLanguagePreferences {
        override val systemLanguage: String? = "fr"
        override val regionalLanguage: String? = null
        override val customDestinationLanguage: String? = null
        override val deviceLocale: String? = null
    }

    private fun audio(kind: String?, name: String? = "Réunion budget 2027.m4a") = BubbleAttachmentBuilder.buildAudio(
        ApiMessageAttachment(id = "a1", mimeType = "audio/mp4", fileUrl = "https://cdn.meeshy.me/a1.m4a", originalName = name, audioKind = kind),
        prefs,
        mediaBaseUrl = null,
    )

    @Test
    fun `la bulle recoit la nature declaree de l'audio et le nom d'un fichier`() {
        assertThat(audio("file").presentation).isEqualTo(AudioPresentation.FILE)
        assertThat(audio("file").fileName).isEqualTo("Réunion budget 2027.m4a")
        assertThat(audio("talkie").presentation).isEqualTo(AudioPresentation.TALKIE)
        assertThat(audio("voicemail").presentation).isEqualTo(AudioPresentation.VOICEMAIL)
    }

    @Test
    fun `un vocal ou un audio sans nature garde le rendu d'aujourd'hui et ne montre jamais son nom`() {
        assertThat(audio("voice").presentation).isEqualTo(AudioPresentation.VOICE)
        assertThat(audio(null).presentation).isEqualTo(AudioPresentation.VOICE)
        assertThat(audio("talkie").fileName).isNull()
        assertThat(audio(null).fileName).isNull()
        assertThat(audio("file", name = "   ").fileName).isNull()
    }

    @Test
    fun `la voix d'origine garde son adresse quand la bulle joue une piste traduite`() {
        val translated = BubbleAttachmentBuilder.buildAudio(
            ApiMessageAttachment(
                id = "a1", mimeType = "audio/mp4", fileUrl = "https://cdn.meeshy.me/a1.m4a",
                translations = mapOf("fr" to ApiAttachmentTranslation(transcription = "Bonjour", url = "https://cdn.meeshy.me/a1-fr.mp3")),
            ),
            prefs,
            mediaBaseUrl = null,
        )

        assertThat(translated.url).isEqualTo("https://cdn.meeshy.me/a1-fr.mp3")
        assertThat(translated.originalUrl).isEqualTo("https://cdn.meeshy.me/a1.m4a")
    }

    @Test
    fun `le lecteur recoit la nature et le titre de la piece`() {
        val state = bubbleVoiceState(audio("file"), playback = null, availability = MediaAvailabilityState.Ready, samples = emptyList())

        assertThat(state.presentation).isEqualTo(AudioPresentation.FILE)
        assertThat(state.title).isEqualTo("Réunion budget 2027.m4a")
    }
}
