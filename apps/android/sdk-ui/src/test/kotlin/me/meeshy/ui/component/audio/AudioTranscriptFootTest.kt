package me.meeshy.ui.component.audio

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ComposerLanguage
import org.junit.Test

class AudioTranscriptFootTest {

    @Test
    fun `une langue sans drapeau connu se montre par son code court`() {
        assertThat(ComposerLanguage.flag("fr")).isEqualTo("🇫🇷")
        assertThat(isWrittenFace(ComposerLanguage.flag("fr"))).isFalse()
        assertThat(ComposerLanguage.flag("tlh")).isEqualTo("TLH")
        assertThat(isWrittenFace(ComposerLanguage.flag("tlh"))).isTrue()
    }
}
