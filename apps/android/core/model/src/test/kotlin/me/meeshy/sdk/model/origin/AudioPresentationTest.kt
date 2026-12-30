package me.meeshy.sdk.model.origin

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.AudioKind
import me.meeshy.sdk.model.ContentOrigin
import me.meeshy.sdk.model.media.AudioCaptureProvenance
import me.meeshy.sdk.model.media.AudioPresentation
import me.meeshy.sdk.model.media.MediaKindLabel
import me.meeshy.sdk.model.media.MediaKindStrings
import me.meeshy.sdk.model.media.UploadProvenance
import me.meeshy.sdk.model.media.formatLongMediaDuration
import me.meeshy.sdk.model.media.withAudioKindFor
import org.junit.Test

class AudioPresentationTest {

    @Test
    fun `chaque nature declaree a son rendu et une nature absente ou inconnue garde le vocal d'aujourd'hui`() {
        assertThat(listOf("voice", "file", "talkie", "voicemail", null, "podcast", "").map(AudioPresentation::of))
            .containsExactly(
                AudioPresentation.VOICE, AudioPresentation.FILE, AudioPresentation.TALKIE, AudioPresentation.VOICEMAIL,
                AudioPresentation.VOICE, AudioPresentation.VOICE, AudioPresentation.VOICE,
            ).inOrder()
    }

    @Test
    fun `le talkie, la messagerie et le fichier disent ce qu ils sont en tete, le vocal reste nu`() {
        assertThat(AudioPresentation.entries.filter { it.hasHeader })
            .containsExactly(AudioPresentation.TALKIE, AudioPresentation.VOICEMAIL, AudioPresentation.FILE)
    }

    @Test
    fun `la duree d'un fichier passe en heures au dela d'une heure`() {
        assertThat(formatLongMediaDuration(6728.4)).isEqualTo("1:52:08")
        assertThat(formatLongMediaDuration(3600.0)).isEqualTo("1:00:00")
        assertThat(formatLongMediaDuration(245.0)).isEqualTo("4:05")
        assertThat(formatLongMediaDuration(0.0)).isEqualTo("0:00")
        assertThat(formatLongMediaDuration(-1.0)).isNull()
        assertThat(formatLongMediaDuration(Double.NaN)).isNull()
        assertThat(formatLongMediaDuration(null)).isNull()
    }

    @Test
    fun `un audio capture dans l'app est un vocal et tout autre audio un fichier`() {
        assertThat(UploadProvenance(ContentOrigin.CAPTURED).withAudioKindFor("audio/mp4").audioKind).isEqualTo(AudioKind.VOICE)
        assertThat(UploadProvenance(ContentOrigin.IMPORTED).withAudioKindFor("audio/mpeg").audioKind).isEqualTo(AudioKind.FILE)
        assertThat(UploadProvenance(ContentOrigin.PASTED).withAudioKindFor("AUDIO/X-M4A").audioKind).isEqualTo(AudioKind.FILE)
        assertThat(UploadProvenance.NONE.withAudioKindFor("audio/ogg").audioKind).isEqualTo(AudioKind.FILE)
    }

    @Test
    fun `une nature deja dite n'est jamais ecrasee et une piece qui n'est pas un audio n'en recoit aucune`() {
        assertThat(AudioCaptureProvenance.TALKIE.withAudioKindFor("audio/mp4")).isEqualTo(AudioCaptureProvenance.TALKIE)
        assertThat(UploadProvenance(ContentOrigin.CAPTURED).withAudioKindFor("video/mp4").audioKind).isNull()
        assertThat(UploadProvenance(ContentOrigin.IMPORTED).withAudioKindFor(null).audioKind).isNull()
    }

    @Test
    fun `les enregistreurs de l'app declarent une capture et leur nature`() {
        assertThat(AudioCaptureProvenance.VOICE).isEqualTo(UploadProvenance(ContentOrigin.CAPTURED, AudioKind.VOICE))
        assertThat(AudioCaptureProvenance.TALKIE).isEqualTo(UploadProvenance(ContentOrigin.CAPTURED, AudioKind.TALKIE))
        assertThat(AudioCaptureProvenance.VOICEMAIL).isEqualTo(UploadProvenance(ContentOrigin.CAPTURED, AudioKind.VOICEMAIL))
        assertThat(AudioCaptureProvenance.TALKIE.multipartMetadata())
            .isEqualTo("""{"origin":"captured","audioKind":"talkie","capturedInApp":true}""")
    }

    private val strings = object : MediaKindStrings {
        override fun name(kind: MediaKindLabel.Kind) = kind.name
        override fun summary(kind: MediaKindLabel.Kind) = if (kind == MediaKindLabel.Kind.AUDIO) "🎙️ Message vocal" else kind.name
        override val voiceMessage = "Message vocal"
        override fun voiceRecording(formattedDuration: String) = "Message vocal ($formattedDuration)"
        override fun audioSummary(presentation: AudioPresentation, fileName: String?) = when (presentation) {
            AudioPresentation.VOICE -> "🎙️ Message vocal"
            AudioPresentation.FILE -> "♫ ${fileName ?: "Fichier audio"}"
            AudioPresentation.TALKIE -> "📻 Talkie"
            AudioPresentation.VOICEMAIL -> "☎ Message après un appel manqué"
        }
    }

    @Test
    fun `l'etiquette d'un audio dit ce qu'il est quand sa nature est connue`() {
        assertThat(MediaKindLabel.audioSummary("talkie", "talkie_2026-12-01_1405.m4a", strings)).isEqualTo("📻 Talkie")
        assertThat(MediaKindLabel.audioSummary("voicemail", null, strings)).isEqualTo("☎ Message après un appel manqué")
        assertThat(MediaKindLabel.audioSummary("file", "Réunion budget 2027.m4a", strings)).isEqualTo("♫ Réunion budget 2027.m4a")
        assertThat(MediaKindLabel.audioSummary("file", "  ", strings)).isEqualTo("♫ Fichier audio")
        assertThat(MediaKindLabel.audioSummary("voice", "Réunion.m4a", strings)).isEqualTo("🎙️ Message vocal")
    }

    @Test
    fun `sans nature l'etiquette reste celle d'aujourd'hui, y compris pour une table qui ne connait pas les natures`() {
        assertThat(MediaKindLabel.audioSummary(null, "Réunion.m4a", strings)).isEqualTo("🎙️ Message vocal")
        val legacy = object : MediaKindStrings {
            override fun name(kind: MediaKindLabel.Kind) = kind.name
            override fun summary(kind: MediaKindLabel.Kind) = "🎙️ Message vocal"
            override val voiceMessage = "Message vocal"
            override fun voiceRecording(formattedDuration: String) = formattedDuration
        }
        assertThat(MediaKindLabel.audioSummary("talkie", null, legacy)).isEqualTo("🎙️ Message vocal")
    }

    @Test
    fun `seul un fichier montre son nom`() {
        assertThat(AudioPresentation.FILE.shownName("  Podcast.mp3 ")).isEqualTo("Podcast.mp3")
        assertThat(AudioPresentation.FILE.shownName("  ")).isNull()
        assertThat(AudioPresentation.FILE.shownName(null)).isNull()
        assertThat(AudioPresentation.VOICE.shownName("note.m4a")).isNull()
        assertThat(AudioPresentation.TALKIE.shownName("note.m4a")).isNull()
        assertThat(AudioPresentation.VOICEMAIL.shownName("note.m4a")).isNull()
    }
}
