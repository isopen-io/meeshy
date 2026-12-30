package me.meeshy.app.feed

import me.meeshy.sdk.model.playback.AudioPlaybackState
import me.meeshy.sdk.model.media.AudioPresentation
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.ApiAttachmentTranscription
import me.meeshy.sdk.model.ApiAttachmentTranslation
import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.model.ApiPostMedia
import me.meeshy.sdk.translation.AutomaticTranslationRule
import org.junit.Rule
import org.junit.Test

class CommentPresentationAudioTest {

    @get:Rule
    val automaticTranslation = AutomaticTranslationRule()

    private class Prefs(override val systemLanguage: String?) : LanguageResolver.ContentLanguagePreferences {
        override val regionalLanguage: String? = null
        override val customDestinationLanguage: String? = null
    }

    private val voice = ApiPostMedia(
        id = "v1",
        mimeType = "audio/mpeg",
        fileUrl = "https://cdn.test/o.mp3",
        transcription = ApiAttachmentTranscription(language = "en"),
        translations = mapOf("fr" to ApiAttachmentTranslation(url = "https://cdn.test/fr.mp3")),
    )

    private fun url(system: String) = CommentProjection
        .build(ApiPostComment(id = "c", content = "", originalLanguage = "en", media = listOf(voice)), Prefs(system), null)
        .media.single().url

    @Test
    fun `un commentaire vocal joue la piste de la langue du lecteur`() {
        assertThat(url("fr")).isEqualTo("https://cdn.test/fr.mp3")
    }

    @Test
    fun `sans piste dans sa langue le lecteur entend l'original`() {
        assertThat(url("de")).isEqualTo("https://cdn.test/o.mp3")
    }

    @Test
    fun `#21810 le son d'un commentaire garde sa nature, un fichier avec son nom`() {
        val file = state(voice.copy(audioKind = "file", originalName = "Podcast.mp3"))
        val talkie = state(voice.copy(audioKind = "talkie", originalName = "note.m4a"))
        val undeclared = state(voice.copy(originalName = "note.m4a"))

        assertThat(file.presentation).isEqualTo(AudioPresentation.FILE)
        assertThat(file.title).isEqualTo("Podcast.mp3")
        assertThat(talkie.presentation).isEqualTo(AudioPresentation.TALKIE)
        assertThat(talkie.title).isNull()
        assertThat(undeclared.presentation).isEqualTo(AudioPresentation.VOICE)
        assertThat(undeclared.title).isNull()
    }

    @Test
    fun `#21810 le son d'un commentaire garde sa nature pendant sa lecture`() {
        val playing = state(voice.copy(audioKind = "talkie"), AudioPlaybackState(attachmentId = "v1", isPlaying = true))

        assertThat(playing.isPlaying).isTrue()
        assertThat(playing.presentation).isEqualTo(AudioPresentation.TALKIE)
    }

    private fun state(media: ApiPostMedia, engine: AudioPlaybackState = AudioPlaybackState()) = CommentAudioPlayback.playerState(
        CommentProjection.build(ApiPostComment(id = "c", content = "", media = listOf(media)), Prefs("fr"), null).media.single(),
        engine,
    )
}
