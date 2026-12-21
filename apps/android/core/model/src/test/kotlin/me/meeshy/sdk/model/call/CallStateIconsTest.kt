package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * #24129 — micro coupé, serveur perdu et reconnexion se disent par une icône seule, la phrase restant pour TalkBack ;
 * la scène audio les range dans l'ordre où elle les disait.
 */
class CallStateIconsTest {

    @Test
    fun `a quiet call shows no state icon`() {
        assertThat(CallStateIcons.stage(isReconnecting = false, isPeerMuted = false, isSignalingDegraded = false)).isEmpty()
    }

    @Test
    fun `the stage keeps its order, reconnection first`() {
        assertThat(CallStateIcons.stage(isReconnecting = true, isPeerMuted = true, isSignalingDegraded = true))
            .containsExactly(CallStateIcon.RECONNECTING, CallStateIcon.PEER_MUTED, CallStateIcon.SIGNALING_DEGRADED)
            .inOrder()
        assertThat(CallStateIcons.stage(isReconnecting = false, isPeerMuted = true, isSignalingDegraded = false))
            .containsExactly(CallStateIcon.PEER_MUTED)
    }

    @Test
    fun `the reduced frame keeps only the most serious state`() {
        assertThat(CallStateIcons.mostSerious(isReconnecting = false, isSignalingDegraded = false, isPeerMuted = false)).isNull()
        assertThat(CallStateIcons.mostSerious(isReconnecting = false, isSignalingDegraded = true, isPeerMuted = true))
            .isEqualTo(CallStateIcon.SIGNALING_DEGRADED)
    }

    @Test
    fun `an absent network shows the lost-network icon, not the reconnection one`() {
        assertThat(CallStateIcons.stage(isReconnecting = true, isPeerMuted = false, isSignalingDegraded = false, isNetworkLost = true))
            .containsExactly(CallStateIcon.NETWORK_LOST)
        assertThat(CallStateIcons.stage(isReconnecting = false, isPeerMuted = true, isSignalingDegraded = false, isNetworkLost = true))
            .containsExactly(CallStateIcon.NETWORK_LOST, CallStateIcon.PEER_MUTED)
            .inOrder()
    }

    @Test
    fun `a link resuming with a network present shows the reconnection icon alone`() {
        assertThat(CallStateIcons.stage(isReconnecting = true, isPeerMuted = false, isSignalingDegraded = false, isNetworkLost = false))
            .containsExactly(CallStateIcon.RECONNECTING)
    }

    @Test
    fun `the network coming back removes the icon`() {
        assertThat(CallStateIcons.stage(isReconnecting = false, isPeerMuted = false, isSignalingDegraded = false, isNetworkLost = false)).isEmpty()
    }

    @Test
    fun `the reduced frame ranks a lost network above every other state`() {
        assertThat(CallStateIcons.mostSerious(isReconnecting = true, isSignalingDegraded = true, isPeerMuted = true, isNetworkLost = true))
            .isEqualTo(CallStateIcon.NETWORK_LOST)
    }
}
