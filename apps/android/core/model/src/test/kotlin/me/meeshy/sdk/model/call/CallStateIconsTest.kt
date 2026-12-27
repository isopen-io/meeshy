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
    fun `my muted mic and the speaker sit where iOS reads them, around the muted contact`() {
        assertThat(
            CallStateIcons.stage(
                isReconnecting = true, isPeerMuted = true, isSignalingDegraded = true,
                isPeerReconnecting = true, isMuted = true, isSpeaker = true,
            ),
        ).containsExactly(
            CallStateIcon.RECONNECTING, CallStateIcon.PEER_RECONNECTING, CallStateIcon.MUTED,
            CallStateIcon.PEER_MUTED, CallStateIcon.SPEAKER, CallStateIcon.SIGNALING_DEGRADED,
        ).inOrder()
    }

    @Test
    fun `each of my two states shows on its own, and a lost network does not hide them`() {
        assertThat(CallStateIcons.stage(isReconnecting = false, isPeerMuted = false, isSignalingDegraded = false, isMuted = true))
            .containsExactly(CallStateIcon.MUTED)
        assertThat(CallStateIcons.stage(isReconnecting = false, isPeerMuted = false, isSignalingDegraded = false, isSpeaker = true))
            .containsExactly(CallStateIcon.SPEAKER)
        assertThat(
            CallStateIcons.stage(
                isReconnecting = true, isPeerMuted = false, isSignalingDegraded = false,
                isNetworkLost = true, isMuted = true, isSpeaker = true,
            ),
        ).containsExactly(CallStateIcon.NETWORK_LOST, CallStateIcon.MUTED, CallStateIcon.SPEAKER).inOrder()
    }

    @Test
    fun `the row places every state once, in the order the stage reads them`() {
        assertThat(CallStateIcons.ROW).containsExactlyElementsIn(CallStateIcon.entries)
        assertThat(CallStateIcons.ROW).containsNoDuplicates()
        val everything = CallStateIcons.stage(
            isReconnecting = true, isPeerMuted = true, isSignalingDegraded = true,
            isPeerReconnecting = true, isMuted = true, isSpeaker = true,
        )
        assertThat(everything).isEqualTo(CallStateIcons.ROW.filter { it in everything })
    }
}
