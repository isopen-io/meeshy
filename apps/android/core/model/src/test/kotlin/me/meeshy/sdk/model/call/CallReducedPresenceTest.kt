package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #24160 — une seule forme réduite à la fois (iOS `CallReducedPresence`). */
class CallReducedPresenceTest {
    private fun resolve(
        shape: CallReducedShape = CallReducedShape.Pill,
        reduced: Boolean = true,
        inConversation: Boolean = false,
        video: Boolean = false,
        systemPip: Boolean = false,
    ) = CallReducedPresence.resolve(shape, reduced, systemPip, inConversation, video)

    @Test
    fun `elsewhere, the chosen shape is the only one`() {
        assertThat(resolve(CallReducedShape.Pill)).isEqualTo(CallReducedPresence.Pill)
        assertThat(resolve(CallReducedShape.Vignette, video = true)).isEqualTo(CallReducedPresence.Vignette)
    }

    @Test
    fun `in the call's conversation an audio call shows nothing but the header counter`() {
        assertThat(resolve(CallReducedShape.Pill, inConversation = true)).isEqualTo(CallReducedPresence.HeaderOnly)
        assertThat(resolve(CallReducedShape.Vignette, inConversation = true)).isEqualTo(CallReducedPresence.HeaderOnly)
    }

    @Test
    fun `in the call's conversation a video call keeps its shape`() {
        assertThat(resolve(CallReducedShape.Vignette, inConversation = true, video = true)).isEqualTo(CallReducedPresence.Vignette)
        assertThat(resolve(CallReducedShape.Pill, inConversation = true, video = true)).isEqualTo(CallReducedPresence.Pill)
    }

    @Test
    fun `full screen or system picture in picture show no reduced shape`() {
        assertThat(resolve(reduced = false)).isEqualTo(CallReducedPresence.None)
        assertThat(resolve(systemPip = true)).isEqualTo(CallReducedPresence.None)
    }

    @Test
    fun `an unknown conversation is no screen's`() {
        assertThat(CallReducedPresence.isInCallConversation(null, "c1")).isFalse()
        assertThat(CallReducedPresence.isInCallConversation("c1", null)).isFalse()
        assertThat(CallReducedPresence.isInCallConversation("c1", "c2")).isFalse()
        assertThat(CallReducedPresence.isInCallConversation("c1", "c1")).isTrue()
    }
}
