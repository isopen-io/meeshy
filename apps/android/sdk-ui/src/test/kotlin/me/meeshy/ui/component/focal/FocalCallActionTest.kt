package me.meeshy.ui.component.focal

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.reading.focal.FocalCallLivePrompt
import me.meeshy.ui.R
import org.junit.Test

class FocalCallActionTest {

    @Test
    fun `a live call the device is not in offers to join`() {
        assertThat(FocalCallAction.label(isLive = true, prompt = FocalCallLivePrompt.JoinHint)).isEqualTo(R.string.focal_call_join_action)
    }

    @Test
    fun `a live call the device is already in says it goes back to the call`() {
        assertThat(FocalCallAction.label(isLive = true, prompt = FocalCallLivePrompt.InTheCall)).isEqualTo(R.string.focal_call_back_action)
    }

    @Test
    fun `a finished call offers to call back`() {
        assertThat(FocalCallAction.label(isLive = false, prompt = FocalCallLivePrompt.JoinHint)).isEqualTo(R.string.focal_call_callback_action)
    }
}
