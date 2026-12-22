package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class CallStatusLabelLawTest {

    @Test
    fun `a ringing call at 5 seconds still says the call is being placed`() {
        assertThat(CallStatusLabelLaw.outgoing(secondsRinging = 5)).isEqualTo(OutgoingRingingLabel.Placing)
    }

    @Test
    fun `at 6 seconds the line becomes the calmer wait for the peer`() {
        assertThat(CallStatusLabelLaw.outgoing(secondsRinging = 6)).isEqualTo(OutgoingRingingLabel.WaitingForPeer)
        assertThat(CallStatusLabelLaw.outgoing(secondsRinging = 45)).isEqualTo(OutgoingRingingLabel.WaitingForPeer)
    }

    @Test
    fun `a negative clock never reads as slow`() {
        assertThat(CallStatusLabelLaw.outgoing(secondsRinging = -3)).isEqualTo(OutgoingRingingLabel.Placing)
    }

    @Test
    fun `the hint under the line appears only with the wait for the peer`() {
        assertThat(CallStatusLabelLaw.showsHint(OutgoingRingingLabel.Placing)).isFalse()
        assertThat(CallStatusLabelLaw.showsHint(OutgoingRingingLabel.WaitingForPeer)).isTrue()
        assertThat(CallStatusLabelLaw.showsHint(OutgoingRingingLabel.PeerRinging)).isFalse()
    }

    @Test
    fun `once the callee's device rings the line says it rings, whatever the clock (#24241)`() {
        assertThat(CallStatusLabelLaw.outgoing(secondsRinging = 0, peerRinging = true)).isEqualTo(OutgoingRingingLabel.PeerRinging)
        assertThat(CallStatusLabelLaw.outgoing(secondsRinging = 45, peerRinging = true)).isEqualTo(OutgoingRingingLabel.PeerRinging)
    }

    @Test
    fun `before the callee's device rings the line is the one of the clock`() {
        assertThat(CallStatusLabelLaw.outgoing(secondsRinging = 2, peerRinging = false)).isEqualTo(OutgoingRingingLabel.Placing)
        assertThat(CallStatusLabelLaw.outgoing(secondsRinging = 6, peerRinging = false)).isEqualTo(OutgoingRingingLabel.WaitingForPeer)
    }

    @Test
    fun `every end reason maps to one of the six motives`() {
        assertThat(CallStatusLabelLaw.motive(CallEndReason.Local)).isEqualTo(CallEndMotive.Local)
        assertThat(CallStatusLabelLaw.motive(CallEndReason.Remote)).isEqualTo(CallEndMotive.Remote)
        assertThat(CallStatusLabelLaw.motive(CallEndReason.Rejected)).isEqualTo(CallEndMotive.Rejected)
        assertThat(CallStatusLabelLaw.motive(CallEndReason.Missed)).isEqualTo(CallEndMotive.Missed)
        assertThat(CallStatusLabelLaw.motive(CallEndReason.ConnectionLost)).isEqualTo(CallEndMotive.ConnectionLost)
        assertThat(CallStatusLabelLaw.motive(CallEndReason.Failed("x"))).isEqualTo(CallEndMotive.Failed)
        assertThat(CallStatusLabelLaw.motive(null)).isEqualTo(CallEndMotive.Local)
    }

    @Test
    fun `the ended panel closes by itself after a beat and holds twelve seconds when a retry is offered`() {
        assertThat(CallStatusLabelLaw.autoDismissMillis(CallEndReason.Remote)).isEqualTo(1_500L)
        assertThat(CallStatusLabelLaw.autoDismissMillis(CallEndReason.Failed("x"))).isEqualTo(12_000L)
        assertThat(CallStatusLabelLaw.autoDismissMillis(CallEndReason.ConnectionLost)).isEqualTo(12_000L)
    }

    @Test
    fun `a callee still waiting for the offer at 5 seconds keeps the plain connecting line`() {
        assertThat(CallStatusLabelLaw.connecting(awaitingOffer = true, secondsWaiting = 5)).isEqualTo(ConnectingLabel.Connecting)
    }

    @Test
    fun `a callee still waiting for the offer at 6 seconds is told the peer is awaited`() {
        assertThat(CallStatusLabelLaw.connecting(awaitingOffer = true, secondsWaiting = 6)).isEqualTo(ConnectingLabel.WaitingForPeer)
    }

    @Test
    fun `once the offer is applied the line is the plain connecting one whatever the clock says`() {
        assertThat(CallStatusLabelLaw.connecting(awaitingOffer = false, secondsWaiting = 20)).isEqualTo(ConnectingLabel.Connecting)
    }

    @Test
    fun `the offer-never-came bound is the 30 seconds iOS holds and has a caller`() {
        assertThat(CallSignalRetryPolicy.OFFER_NEVER_CAME_TIMEOUT_MS).isEqualTo(CallRules.OFFER_TIMEOUT_MS)
    }
}
