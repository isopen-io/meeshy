package me.meeshy.app.navigation

import android.net.Uri
import com.google.common.truth.Truth.assertThat
import me.meeshy.app.calls.CallStatus
import me.meeshy.sdk.model.call.WaitingCall
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class IncomingCallBannerRoutingTest {

    private val offer = WaitingCall(
        callId = "call-1", callerId = "u-bob", callerName = "Bob", isVideo = true,
        conversationId = "conv-9",
    )

    @Test
    fun `a foreground offer at rest rings in the banner with the server identity`() {
        val config = LaunchRouter.incomingBannerConfig(offer, Routes.CONVERSATIONS, CallStatus.IDLE)!!

        assertThat(config.callId).isEqualTo("call-1")
        assertThat(config.conversationId).isEqualTo("conv-9")
        assertThat(config.peerId).isEqualTo("u-bob")
        assertThat(config.peerName).isEqualTo("Bob")
        assertThat(config.isVideo).isTrue()
        assertThat(config.isOutgoing).isFalse()
    }

    @Test
    fun `a settled call does not hold the banner back`() {
        assertThat(LaunchRouter.incomingBannerConfig(offer, Routes.CONVERSATIONS, CallStatus.ENDED)).isNotNull()
    }

    @Test
    fun `an offer during a live call keeps the call-waiting path`() {
        assertThat(LaunchRouter.incomingBannerConfig(offer, Routes.CONVERSATIONS, CallStatus.CONNECTED)).isNull()
        assertThat(LaunchRouter.incomingBannerConfig(offer, Routes.CONVERSATIONS, CallStatus.INCOMING)).isNull()
    }

    @Test
    fun `an offer on the call screen never opens a banner`() {
        assertThat(LaunchRouter.incomingBannerConfig(offer, CallRoute.PATTERN, CallStatus.IDLE)).isNull()
    }

    @Test
    fun `answering from the banner reopens the same ring answered at once`() {
        val config = LaunchRouter.incomingBannerConfig(offer, Routes.CONVERSATIONS, CallStatus.IDLE)!!
        val uri = Uri.parse(CallRoute.answer(config))

        assertThat(uri.getQueryParameter(CallRoute.ANSWER_ARG)).isEqualTo("true")
        assertThat(uri.getQueryParameter(CallRoute.INCOMING_ARG)).isEqualTo("true")
        assertThat(uri.getQueryParameter(CallRoute.CALL_ID_ARG)).isEqualTo("call-1")
        assertThat(uri.getQueryParameter(CallRoute.PEER_ID_ARG)).isEqualTo("u-bob")
        assertThat(CallRoute.config(
            conversationId = uri.getQueryParameter(CallRoute.CONVERSATION_ID_ARG),
            peerName = uri.getQueryParameter(CallRoute.PEER_NAME_ARG),
            isVideo = uri.getQueryParameter(CallRoute.VIDEO_ARG)?.toBoolean(),
            callId = uri.getQueryParameter(CallRoute.CALL_ID_ARG),
            incoming = true,
            peerId = uri.getQueryParameter(CallRoute.PEER_ID_ARG),
        )).isEqualTo(config)
    }
}
