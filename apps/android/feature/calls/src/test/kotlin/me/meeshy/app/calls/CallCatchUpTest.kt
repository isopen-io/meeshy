package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableSharedFlow
import me.meeshy.sdk.socket.CallSignalManager
import me.meeshy.sdk.socket.SocketManager
import org.junit.Test

/**
 * Ce qu'une passerelle, d'hier ou d'aujourd'hui, retient des appels à la naissance d'une socket : avant
 * l'authentification elle ignore `call:check-active` et refuse `call:end` (#26647).
 */
class CallCatchUpTest {

    /** La passerelle, vue par la socket : ce qu'elle a pris en compte, dans l'ordre. */
    private class Gateway {
        var connected = false
        var knowsAccount = false
        val counted = mutableListOf<String>()
        val connections = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
        val authentications = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

        val sockets: SocketManager = mockk(relaxed = true) {
            every { this@mockk.connected } returns connections
            every { authenticated } returns authentications
        }
        val signals: CallSignalManager = mockk(relaxed = true) {
            every { isSocketConnected } answers { this@Gateway.connected }
            every { emitCheckActive() } answers { if (knowsAccount) counted += "check-active" }
            every { emitEnd(any(), any()) } answers { end(firstArg(), secondArg()) }
            every { emitEndAcked(any(), any(), any()) } answers {
                thirdArg<(Boolean) -> Unit>().invoke(end(firstArg(), secondArg()))
            }
        }
        val ends = CallEndReconciler(signals)

        init {
            CallCatchUp(sockets, signals, ends).bind(CoroutineScope(Dispatchers.Unconfined))
        }

        fun connect() {
            connected = true
            knowsAccount = false
            connections.tryEmit(Unit)
        }

        fun authenticate() {
            knowsAccount = true
            authentications.tryEmit(Unit)
        }

        private fun end(callId: String, reason: String?): Boolean {
            if (connected && knowsAccount) counted += "end $callId $reason"
            return connected && knowsAccount
        }
    }

    @Test
    fun `un refus prononce socket froide atteint la passerelle des qu'elle connait le compte`() {
        val gateway = Gateway()
        gateway.ends.decline("call-1")

        gateway.connect()
        assertThat(gateway.counted).isEmpty()
        gateway.authenticate()

        assertThat(gateway.counted).containsExactly("end call-1 rejected", "check-active").inOrder()
    }

    @Test
    fun `un refus prononce entre la connexion et l'authentification n'est pas perdu`() {
        val gateway = Gateway()
        gateway.connect()

        gateway.ends.decline("call-1")
        gateway.authenticate()

        assertThat(gateway.counted).containsExactly("end call-1 rejected", "check-active").inOrder()
    }

    @Test
    fun `un refus accuse ne repart plus, et chaque connexion redemande les appels qui sonnent`() {
        val gateway = Gateway()
        gateway.ends.decline("call-1")
        gateway.connect()
        gateway.authenticate()

        gateway.connect()
        gateway.authenticate()

        assertThat(gateway.counted).containsExactly("end call-1 rejected", "check-active", "check-active").inOrder()
    }
}
