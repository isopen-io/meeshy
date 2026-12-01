package me.meeshy.ui.component.media

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.media.MediaKindLabel
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AudioKindLabelsTest {
    private fun strings() = ResourceMediaKindStrings(ApplicationProvider.getApplicationContext<Application>())

    @Test @Config(qualifiers = "fr")
    fun `un audio dit ce qu'il est en francais`() {
        val s = strings()
        assertThat(MediaKindLabel.audioSummary("talkie", "talkie_2026-12-01_1405.m4a", s)).isEqualTo("📻 Talkie")
        assertThat(MediaKindLabel.audioSummary("voicemail", null, s)).isEqualTo("☎ Message après un appel manqué")
        assertThat(MediaKindLabel.audioSummary("file", "Réunion budget 2027.m4a", s)).isEqualTo("♫ Réunion budget 2027.m4a")
        assertThat(MediaKindLabel.audioSummary("file", null, s)).isEqualTo("♫ Fichier audio")
        assertThat(MediaKindLabel.audioSummary("voice", "Réunion.m4a", s)).isEqualTo("🎙️ Message vocal")
        assertThat(MediaKindLabel.audioSummary(null, "Réunion.m4a", s)).isEqualTo("🎙️ Message vocal")
    }

    @Test @Config(qualifiers = "en")
    fun `un audio dit ce qu'il est en anglais`() {
        val s = strings()
        assertThat(MediaKindLabel.audioSummary("talkie", null, s)).isEqualTo("📻 Walkie-talkie")
        assertThat(MediaKindLabel.audioSummary("voicemail", null, s)).isEqualTo("☎ Message after a missed call")
    }

    @Test
    fun `chaque langue porte les trois natures et le titre du lecteur`() {
        listOf("en", "fr", "es", "pt", "de", "it", "ar").forEach { locale ->
            val config = android.content.res.Configuration().apply { setLocale(java.util.Locale.forLanguageTag(locale)) }
            val res = ApplicationProvider.getApplicationContext<Application>().createConfigurationContext(config).resources
            listOf(
                me.meeshy.ui.R.string.media_summary_talkie,
                me.meeshy.ui.R.string.media_summary_voicemail,
                me.meeshy.ui.R.string.media_summary_audio_file_unnamed,
                me.meeshy.ui.R.string.audio_player_kind_file,
                me.meeshy.ui.R.string.audio_player_kind_talkie,
                me.meeshy.ui.R.string.audio_player_kind_voicemail,
            ).forEach { assertThat(res.getString(it)).isNotEmpty() }
            assertThat(res.getString(me.meeshy.ui.R.string.media_summary_audio_file, "x.m4a")).endsWith("x.m4a")
        }
    }
}
