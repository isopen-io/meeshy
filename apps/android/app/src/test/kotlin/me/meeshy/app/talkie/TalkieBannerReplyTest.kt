package me.meeshy.app.talkie

import android.Manifest
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.LocalViewModelStoreOwner
import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.flow.MutableStateFlow
import me.meeshy.app.chat.ChatHeaderTalkieViewModel
import me.meeshy.sdk.model.relation.TalkieHoldDelivery
import me.meeshy.sdk.model.relation.TalkieSendPhase
import me.meeshy.sdk.model.relation.TalkieSpeaker
import me.meeshy.sdk.talkie.TalkieSendControl
import me.meeshy.sdk.talkie.TalkieSender
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * #26825 — répondre depuis le bandeau ne coupe pas la voix reçue : dans des écouteurs on s'entend à deux, et sur le
 * haut-parleur c'est la règle du micro ouvert (#20583) qui la fait taire, elle seule. Iso iOS (`replyingTo`, #20579).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "fr")
class TalkieBannerReplyTest {

    @get:Rule
    val compose = createComposeRule()

    private val alice = TalkieSpeaker("t1", "alice", openedAtMs = 0, maxDurationMs = 30_000, name = "Alice")
    private val emitter = mockk<TalkieSender>(relaxed = true) {
        every { phase } returns MutableStateFlow(TalkieSendPhase.Idle)
        every { waking } returns MutableStateFlow(false)
        every { notice } returns MutableStateFlow(null)
    }
    private val hold = mockk<TalkieSendControl>(relaxed = true) {
        every { sender } returns emitter
        every { withdrawn } returns MutableStateFlow(false)
    }
    private val offering = mockk<ChatHeaderTalkieViewModel>(relaxed = true) {
        every { control } returns hold
        every { offered } returns MutableStateFlow(true)
    }
    private val owner = object : ViewModelStoreOwner {
        override val viewModelStore = ViewModelStore().apply { put("talkie-banner-alice", offering) }
    }
    private val muted = mutableListOf<String>()

    @Before
    fun micIsGranted() = shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(Manifest.permission.RECORD_AUDIO)

    private fun show() = compose.setContent {
        CompositionLocalProvider(LocalViewModelStoreOwner provides owner) {
            MeeshyTheme { TalkieBannerHost(live = alice, onMute = { muted += it }) }
        }
    }

    @Test
    fun `maintenir Parler ouvre ma reponse sans couper la voix qui sonne, et Couper reste offert`() {
        show()

        compose.onNodeWithTag(TALKIE_TALK_TAG).performTouchInput { down(center) }
        compose.waitForIdle()

        verify { hold.press("alice", TalkieHoldDelivery.LIVE) }
        assertThat(muted).isEmpty()
        compose.onNodeWithTag(TALKIE_MUTE_TAG).assertIsDisplayed()
    }

    @Test
    fun `Couper fait toujours taire la voix`() {
        show()

        compose.onNodeWithTag(TALKIE_MUTE_TAG).performClick()

        assertThat(muted).containsExactly("t1")
    }
}
