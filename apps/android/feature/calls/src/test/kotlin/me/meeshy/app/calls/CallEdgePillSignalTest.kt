package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.call.CallSignalStrength
import me.meeshy.sdk.model.call.CallState
import me.meeshy.sdk.model.call.ConnectionQuality
import org.junit.Test

/** #24349 — le réseau que la pilule de bord montre en permanence : celui de l'en-tête, et « perdu » pendant une reprise. */
class CallEdgePillSignalTest {
    private val config = CallConfig(peerId = "u1", peerName = "Alice", isVideo = false, isOutgoing = true)

    private fun at(state: CallState, quality: ConnectionQuality?) =
        CallPresenter.present(state, config, CallMedia(), elapsedSeconds = 42, connectionQuality = quality)

    @Test
    fun `connected, the pill reads the measured quality like the header`() {
        assertThat(edgePillSignal(at(CallState.Connected, ConnectionQuality.POOR))).isEqualTo(CallSignalStrength.POOR)
        assertThat(edgePillSignal(at(CallState.Connected, ConnectionQuality.EXCELLENT))).isEqualTo(CallSignalStrength.EXCELLENT)
    }

    @Test
    fun `before the first reading, the pill says the link is still negotiating`() {
        assertThat(edgePillSignal(at(CallState.Connected, null))).isEqualTo(CallSignalStrength.CONNECTING)
    }

    @Test
    fun `while the link is being recovered, a stale good reading is not shown as good`() {
        val reconnecting = at(CallState.Reconnecting(attempt = 1), ConnectionQuality.EXCELLENT)

        assertThat(reconnecting.status).isEqualTo(CallStatus.RECONNECTING)
        assertThat(edgePillSignal(reconnecting)).isEqualTo(CallSignalStrength.LOST)
    }
}
