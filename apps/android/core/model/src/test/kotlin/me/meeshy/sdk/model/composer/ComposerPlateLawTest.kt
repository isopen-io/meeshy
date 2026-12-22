package me.meeshy.sdk.model.composer

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import org.junit.Test

class ComposerPlateLawTest {
    @Test
    fun `rien d'ouvert avec la ligne - la barre reste transparente`() {
        assertThat(ComposerPlateLaw.isShown(ComposerPlateLaw.Context())).isFalse()
    }

    @Test
    fun `ce qui s'ouvre avec la ligne appelle la plaque`() {
        listOf(
            ComposerPlateLaw.Context(recording = true),
            ComposerPlateLaw.Context(panelOpen = true),
            ComposerPlateLaw.Context(quoted = true),
            ComposerPlateLaw.Context(attached = true),
            ComposerPlateLaw.Context(bandOpen = true),
            ComposerPlateLaw.Context(formatting = true),
            ComposerPlateLaw.Context(notice = true),
        ).forEach { context ->
            assertWithMessage(context.toString()).that(ComposerPlateLaw.isShown(context)).isTrue()
        }
    }
}
