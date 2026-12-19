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

    private fun banner(landing: IncomingOfferLanding) = (landing as IncomingOfferLanding.Banner).config

    @Test
    fun `a foreground offer at rest rings in the banner with the server identity`() {
        val config = banner(LaunchRouter.incomingOfferLanding(offer, Routes.CONVERSATIONS, CallStatus.IDLE))

        assertThat(config.callId).isEqualTo("call-1")
        assertThat(config.conversationId).isEqualTo("conv-9")
        assertThat(config.peerId).isEqualTo("u-bob")
        assertThat(config.peerName).isEqualTo("Bob")
        assertThat(config.isVideo).isTrue()
        assertThat(config.isOutgoing).isFalse()
    }

    @Test
    fun `a settled call does not hold the banner back`() {
        assertThat(LaunchRouter.incomingOfferLanding(offer, Routes.CONVERSATIONS, CallStatus.ENDED))
            .isInstanceOf(IncomingOfferLanding.Banner::class.java)
    }

    @Test
    fun `an offer while a call already rings off screen never pulls the full screen over the banner`() {
        assertThat(LaunchRouter.incomingOfferLanding(offer, Routes.CONVERSATIONS, CallStatus.INCOMING)).isEqualTo(IncomingOfferLanding.Stay)
    }

    @Test
    fun `an offer during a reduced live call keeps the route it had before the banner`() {
        assertThat(LaunchRouter.incomingOfferLanding(offer, Routes.CONVERSATIONS, CallStatus.CONNECTED))
            .isEqualTo(IncomingOfferLanding.Screen(LaunchRouter.routeIncomingSocketOffer(offer, Routes.CONVERSATIONS)!!))
    }

    @Test
    fun `an offer on the call screen stays with the call-waiting banner`() {
        assertThat(LaunchRouter.incomingOfferLanding(offer, CallRoute.PATTERN, CallStatus.IDLE)).isEqualTo(IncomingOfferLanding.Stay)
        assertThat(LaunchRouter.incomingOfferLanding(offer, CallRoute.PATTERN, CallStatus.CONNECTED)).isEqualTo(IncomingOfferLanding.Stay)
    }

    @Test
    fun `the full screen opened from the banner re-enters the same call without answering it a second time`() {
        val config = banner(LaunchRouter.incomingOfferLanding(offer, Routes.CONVERSATIONS, CallStatus.IDLE))
        val uri = Uri.parse(CallRoute.reopen(config))

        assertThat(uri.getQueryParameter(CallRoute.ANSWER_ARG)).isEqualTo("false")
        assertThat(uri.getQueryParameter(CallRoute.INCOMING_ARG)).isEqualTo("true")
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
