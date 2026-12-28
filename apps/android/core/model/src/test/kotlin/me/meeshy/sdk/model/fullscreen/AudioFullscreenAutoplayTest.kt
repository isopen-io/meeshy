package me.meeshy.sdk.model.fullscreen

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.QueuedAudio
import org.junit.Test

/** « Lecture automatique » du plein écran audio (#26782) : ce qui suit la fin d'un vocal, et rien d'autre. */
class AudioFullscreenAutoplayTest {

    private fun voice(id: String, isProtected: Boolean = false) = QueuedAudio(
        attachmentId = id, messageId = "m$id", conversationId = "c", fileUrl = "u/$id", durationMs = 5_000L,
        senderName = "N", senderAvatarUrl = null, receivedAtEpochMs = 0L, isProtected = isProtected,
    )

    private fun after(vararg upcoming: QueuedAudio, isOn: Boolean) =
        AudioFullscreenAutoplay.afterTrackEnd(upcoming.toList(), isOn).map { it.attachmentId }

    @Test
    fun `sans choix, elle est desactivee`() {
        assertThat(AudioFullscreenAutoplay.DEFAULT_ON).isFalse()
    }

    @Test
    fun `desactivee, rien ne suit la fin d un vocal`() {
        assertThat(after(voice("b"), voice("c"), isOn = false)).isEmpty()
    }

    @Test
    fun `activee, la suite garde son ordre`() {
        assertThat(after(voice("b"), voice("c"), isOn = true)).containsExactly("b", "c").inOrder()
    }

    @Test
    fun `apres le dernier vocal, rien ne suit`() {
        assertThat(after(isOn = true)).isEmpty()
    }

    @Test
    fun `un vocal protege est passe, jamais lance seul`() {
        assertThat(after(voice("b", isProtected = true), voice("c"), isOn = true)).containsExactly("c")
        assertThat(after(voice("b", isProtected = true), isOn = true)).isEmpty()
    }

    @Test
    fun `l interrupteur ne s offre que si un autre vocal existe`() {
        assertThat(AudioFullscreenAutoplay.isOffered(pageCount = 1)).isFalse()
        assertThat(AudioFullscreenAutoplay.isOffered(pageCount = 2)).isTrue()
    }

    @Test
    fun `le nom s ecrit quand il tient, sinon le glyphe le remplace`() {
        assertThat(AudioFullscreenAutoplay.namesItself(freeDp = 240f, nameDp = 130f, faceDp = 90f)).isTrue()
        assertThat(AudioFullscreenAutoplay.namesItself(freeDp = 219f, nameDp = 130f, faceDp = 90f)).isFalse()
    }
}
