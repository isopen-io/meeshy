package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.call.ActiveCallSession
import me.meeshy.sdk.model.preview.ConversationActiveCall
import org.junit.Test

/** #26649 — combien de sondes de l'appel en cours partent pour un fil ouvert, et dans quel cas aucune. */
@OptIn(ExperimentalCoroutinesApi::class)
class ChatActiveCallControllerTest {

    private class Rig(private val test: TestScope, row: ApiConversation?, var connected: Boolean = true, var served: ActiveCallSession? = null) {
        val rows = MutableStateFlow(row)
        val state = ChatStateAccess(MutableStateFlow(ChatUiState(conversationId = "c1")))
        var probes = 0
        var gate: CompletableDeferred<Unit>? = null
        val controller = ChatActiveCallController(
            scope = test.backgroundScope,
            state = state,
            rows = rows,
            isRealtimeConnected = { connected },
            probe = {
                probes += 1
                val answer = served
                gate?.await()
                answer
            },
        )

        /** Le fil s'ouvre, puis son écran passe au premier plan pour la première fois. */
        fun open(): Rig = apply {
            controller.start()
            test.runCurrent()
            resume()
        }

        fun resume() {
            controller.onResumed()
            test.runCurrent()
        }

        val shown: String? get() = state.value.activeCall?.id
    }

    private fun quiet() = ApiConversation(id = "c1")
    private fun live(id: String) =
        quiet().copy(activeCall = ConversationActiveCall(id = id, kind = "video", startedAt = "2026-12-27T00:00:00.000Z"))
    private fun session(id: String) = ActiveCallSession(id = id, conversationId = "c1", mode = "p2p", status = "active")

    @Test
    fun `une ligne sans appel ne coute aucune sonde, ni a l'ouverture ni aux reprises`() = runTest {
        val rig = Rig(this, quiet()).open()

        repeat(3) { rig.resume() }

        assertThat(rig.probes).isEqualTo(0)
        assertThat(rig.shown).isNull()
    }

    @Test
    fun `une ligne qui annonce un appel en lit les participants, une fois`() = runTest {
        val rig = Rig(this, live("a"), served = session("a")).open()

        assertThat(rig.probes).isEqualTo(1)
        assertThat(rig.shown).isEqualTo("a")
    }

    @Test
    fun `un fil ouvert sans ligne ne demande l'appel qu'une fois`() = runTest {
        val rig = Rig(this, row = null, connected = false, served = session("a")).open()
        rig.rows.value = live("a")
        runCurrent()

        assertThat(rig.shown).isEqualTo("a")
        assertThat(rig.probes).isAtMost(2)
    }

    @Test
    fun `un appel qui commence pendant que le fil est ouvert s'affiche`() = runTest {
        val rig = Rig(this, quiet(), served = session("a")).open()

        rig.rows.value = live("a")
        runCurrent()

        assertThat(rig.shown).isEqualTo("a")
        assertThat(rig.probes).isEqualTo(1)
    }

    @Test
    fun `la fin annoncee par la ligne retire l'appel sans requete, meme une sonde en vol`() = runTest {
        val rig = Rig(this, live("a"), served = session("a"))
        rig.gate = CompletableDeferred()
        rig.open()

        rig.rows.value = quiet()
        runCurrent()
        rig.gate?.complete(Unit)
        runCurrent()

        assertThat(rig.shown).isNull()
        assertThat(rig.probes).isEqualTo(1)
    }

    @Test
    fun `une reprise socket fermee redemande l'appel`() = runTest {
        val rig = Rig(this, quiet()).open()
        rig.connected = false
        rig.served = session("a")

        rig.resume()

        assertThat(rig.probes).isEqualTo(1)
        assertThat(rig.shown).isEqualTo("a")
    }

    @Test
    fun `deux demandes rapprochees n'en font qu'une`() = runTest {
        val rig = Rig(this, quiet()).open()
        rig.gate = CompletableDeferred()

        repeat(2) { rig.controller.refresh() }
        runCurrent()

        assertThat(rig.probes).isEqualTo(1)
    }

    @Test
    fun `rejoindre un appel fini le retire sans seconde sonde`() = runTest {
        val rig = Rig(this, live("a"), served = session("a")).open()

        rig.controller.ended()
        runCurrent()

        assertThat(rig.shown).isNull()
        assertThat(rig.probes).isEqualTo(1)
    }
}
