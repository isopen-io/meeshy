package me.meeshy.ui.component.focal

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.reading.focal.FocalCallLivePrompt
import me.meeshy.ui.R
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class FocalCallActionTest {
    private val context: Context get() = ApplicationProvider.getApplicationContext()

    private fun spoken(isLive: Boolean, prompt: FocalCallLivePrompt) = context.getString(FocalCallAction.label(isLive, prompt))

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

    @Test
    fun `each action is named by what it does, never by the gesture TalkBack already announces`() {
        assertThat(spoken(isLive = true, prompt = FocalCallLivePrompt.JoinHint)).isEqualTo("Join the call")
        assertThat(spoken(isLive = true, prompt = FocalCallLivePrompt.InTheCall)).isEqualTo("Back to the call")
        assertThat(spoken(isLive = false, prompt = FocalCallLivePrompt.JoinHint)).isEqualTo("Call back")
    }

    @Test
    @Config(qualifiers = "fr")
    fun `in french the device already in the call is offered to go back to it`() {
        assertThat(spoken(isLive = true, prompt = FocalCallLivePrompt.InTheCall)).isEqualTo("Retour à l'appel")
        assertThat(spoken(isLive = true, prompt = FocalCallLivePrompt.JoinHint)).isEqualTo("Rejoindre l'appel")
    }
}
