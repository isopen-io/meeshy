package me.meeshy.sdk.model.composer

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class PendingComposerLaunchTest {

    private val pending = PendingComposerLaunch("conv-1", ComposerLaunch.Camera, postedAtMillis = 1_000L)

    @Test
    fun `an opening belongs to its conversation within the window`() {
        assertThat(pending.isFor("conv-1", 1_000L)).isTrue()
        assertThat(pending.isFor("conv-1", 1_000L + PendingComposerLaunch.WINDOW_MILLIS)).isTrue()
    }

    @Test
    fun `another conversation does not take it`() {
        assertThat(pending.isFor("conv-2", 1_000L)).isFalse()
    }

    @Test
    fun `an opening is forgotten past the window, or when the clock went back`() {
        assertThat(pending.isFor("conv-1", 1_001L + PendingComposerLaunch.WINDOW_MILLIS)).isFalse()
        assertThat(pending.isFor("conv-1", 999L)).isFalse()
    }
}
